import * as cdk from 'aws-cdk-lib';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct, IDependable } from 'constructs';
import { ConfigWriter, getConfigTableName, LoadedConfig } from './config-table';

export interface WdkModuleOutput {
  propertyName: string;
  value: string;
  type: string;
}

export interface WdkModuleProps extends cdk.StackProps {
  prefixName: string;
  stageName: string;
  moduleName: string;
  /**
   * Input values resolved before stack construction (see resolveInputs).
   * Format: { "stackName.propertyName": "value" }
   */
  loadedConfig?: LoadedConfig;
  /**
   * When true, shareable outputs are also written to the stage DynamoDB
   * config table at deploy time. Plain-CDK usage leaves this off; the
   * conjure CLI sets it via `wdk:publishOutputs=true`.
   */
  publishOutputs?: boolean;
}

/**
 * Base class for WDK modules: deterministic stack naming/tagging, always-on
 * CfnOutputs, and optional config-table output publishing.
 */
export abstract class WdkModule<T extends WdkModuleProps = WdkModuleProps> extends cdk.Stack {
  protected readonly prefixName: string;
  protected readonly stageName: string;
  protected readonly moduleName: string;
  protected readonly configTableName: string;
  protected readonly loadedConfig: LoadedConfig;
  protected readonly props: Omit<
    T,
    'prefixName' | 'stageName' | 'moduleName' | 'loadedConfig' | 'publishOutputs' | 'outputs'
  >;
  private readonly moduleOutputs: WdkModuleOutput[] = [];
  /** Constructs the ConfigWriter must wait for (e.g. the config table when this stack creates it). */
  protected readonly publishDependencies: IDependable[] = [];

  constructor(scope: Construct, id: string, props: T) {
    super(scope, id, props);

    this.prefixName = props.prefixName;
    this.stageName = props.stageName;
    this.moduleName = props.moduleName;
    this.configTableName = getConfigTableName(props.prefixName, props.stageName);
    this.loadedConfig = props.loadedConfig ?? {};

    const { prefixName, stageName, moduleName, loadedConfig, publishOutputs, outputs, ...customProps } =
      props as T & { outputs?: cdk.StackProps };
    this.props = customProps as typeof this.props;

    cdk.Tags.of(this).add('Project', this.prefixName);
    cdk.Tags.of(this).add('Stage', this.stageName);
    cdk.Tags.of(this).add('Module', this.moduleName);
    cdk.Tags.of(this).add('ManagedBy', 'WDK');

    this.initialize();

    if (props.publishOutputs && this.moduleOutputs.length > 0) {
      const writer = new ConfigWriter(this, 'ConfigWriter', {
        tableName: this.configTableName,
        stackName: this.moduleName,
        properties: this.moduleOutputs,
      });
      writer.node.addDependency(...this.publishDependencies);
    }
  }

  /** Get a configuration value provided by another stack ("stackName.propertyName"). */
  protected getInput(stackName: string, propertyName: string): string {
    const key = `${stackName}.${propertyName}`;
    const value = this.loadedConfig[key];
    if (value === undefined) {
      throw new Error(
        `Config value not found: ${key}\n` +
          `Provide it via -c wdk:inputs, an inputs file (wdk.inputs.${this.stageName}.json), ` +
          'or the stage config table (wdk:configSource=dynamodb via the conjure CLI).'
      );
    }
    return value;
  }

  /**
   * Read a guided-setup answer saved by `conjure add-module` / `conjure configure`.
   * Values are stored as strings; JSON-looking values are parsed so "true",
   * numbers and arrays come back typed. Returns `fallback` when the answer is
   * missing, "null" or empty.
   */
  protected getSetup<T>(propertyName: string, fallback: T): T {
    const raw = this.loadedConfig[`${this.moduleName}.setup.${propertyName}`];
    if (raw === undefined || raw === 'null' || raw === '') return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return raw as unknown as T;
    }
  }

  /** The foundation KMS key for this stage (created by the foundation stack). */
  protected getFoundationEncryptionKey(): kms.IKey {
    const keyArn = cdk.Fn.importValue(`${this.prefixName}-${this.stageName}-foundation-EncryptionKeyArn`);
    return kms.Key.fromKeyArn(this, 'FoundationEncryptionKey', keyArn);
  }

  /** The foundation access-logs bucket for this stage. */
  protected getFoundationAccessLogsBucket(): s3.IBucket {
    const prefix = `${this.prefixName}-${this.stageName}-foundation`;
    return s3.Bucket.fromBucketAttributes(this, 'FoundationAccessLogsBucket', {
      bucketName: cdk.Fn.importValue(`${prefix}-AccessLogsBucketName`),
      bucketArn: cdk.Fn.importValue(`${prefix}-AccessLogsBucketArn`),
    });
  }

  /** '{prefixName}-{stageName}' — the resource name prefix for this stage. */
  protected getPrefix(): string {
    return `${this.prefixName}-${this.stageName}`;
  }

  /** Override to define the module's resources. */
  protected abstract initialize(): void;

  /**
   * Emit a CloudFormation output with export name
   * `${prefix}-${stage}-${module}-${name}`.
   * When `shareable` is true, the value is also published to the stage
   * config table when `wdk:publishOutputs=true`.
   */
  protected createOutput(name: string, value: string, type: string = 'string', shareable = false): void {
    // CloudFormation rejects empty export values, so an empty literal (e.g. a disabled feature) is
    // emitted without an export; it is still published to the config table as "".
    const empty = !cdk.Token.isUnresolved(value) && value.trim() === '';
    new cdk.CfnOutput(this, name, {
      value: empty ? '-' : value,
      description: empty ? 'Not set (feature disabled)' : undefined,
      exportName: empty ? undefined : `${this.prefixName}-${this.stageName}-${this.moduleName}-${name}`,
    });
    if (shareable) {
      this.moduleOutputs.push({ propertyName: name, value, type });
    }
  }
}
