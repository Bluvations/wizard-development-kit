import { Construct } from 'constructs';
import {
  aws_s3 as s3,
  aws_kms as kms,
  Stack,
  RemovalPolicy,
  Duration,
} from 'aws-cdk-lib';
import * as fs from 'fs';
import * as path from 'path';
import { WDK_CONTEXT } from '../context';

export interface WdkS3DefaultsConfig {
  deepArchiveTransitionEnabled: boolean;
  deepArchiveTransitionUnit?: 'days' | 'weeks' | 'months' | 'years';
  deepArchiveTransitionValue?: number;
  expirationEnabled: boolean;
  expirationUnit?: 'days' | 'weeks' | 'months' | 'years';
  expirationValue?: number;
}

/**
 * Lifecycle defaults: `wdk:s3Defaults` CDK context first, then
 * wdk/wdk-s3-defaults.json walking up from cwd (CLI projects).
 */
function loadWdkS3Defaults(scope: Construct): WdkS3DefaultsConfig | undefined {
  const fromContext = Stack.of(scope).node.tryGetContext(WDK_CONTEXT.s3Defaults);
  if (fromContext && typeof fromContext === 'object') {
    return fromContext as WdkS3DefaultsConfig;
  }
  let dir = process.cwd();
  while (true) {
    const candidate = path.join(dir, 'wdk', 'wdk-s3-defaults.json');
    if (fs.existsSync(candidate)) {
      try {
        return JSON.parse(fs.readFileSync(candidate, 'utf-8'));
      } catch {
        return undefined;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** Properties for the WdkS3 construct. */
export interface WdkS3Props {
  /** '{prefix}-{stage}' — used to locate the foundation access-logs bucket. */
  readonly prefix: string;
  readonly bucketName?: string;
  /** @default RemovalPolicy.RETAIN */
  readonly removalPolicy?: RemovalPolicy;
  /** Only works when removalPolicy is DESTROY. @default false */
  readonly autoDeleteObjects?: boolean;
  /** Custom KMS key; defaults to S3 managed encryption. */
  readonly encryptionKey?: kms.IKey;
  /** @default true */
  readonly versioned?: boolean;
  /** @default true */
  readonly serverAccessLogsEnabled?: boolean;
  /** Override the foundation access-logs bucket name ('{prefix}-access-logs'). */
  readonly serverAccessLogsBucketNameOverride?: string;
  /** @default 'access-logs/' */
  readonly serverAccessLogsPrefix?: string;
  readonly lifecycleRules?: s3.LifecycleRule[];
  /** @default true */
  readonly applyDefaultLifecycleRules?: boolean;
  /** @default true */
  readonly enableIntelligentTiering?: boolean;
  readonly cors?: s3.CorsRule[];
  /** @default true */
  readonly enforceSSL?: boolean;
  /** @default false */
  readonly eventBridgeEnabled?: boolean;
  readonly additionalProps?: Partial<s3.BucketProps>;
}

/**
 * WdkS3 — a best-practice S3 bucket: encryption, blocked public access,
 * versioning, server access logging, lifecycle rules, SSL enforcement.
 */
export class WdkS3 extends Construct {
  public readonly bucket: s3.Bucket;

  constructor(scope: Construct, id: string, props: WdkS3Props) {
    super(scope, id);

    const wdkDefaults = loadWdkS3Defaults(this);

    const versioned = props.versioned ?? true;
    const serverAccessLogsEnabled = props.serverAccessLogsEnabled ?? true;
    const applyDefaultLifecycleRules = props.applyDefaultLifecycleRules ?? true;
    const enableIntelligentTiering = props.enableIntelligentTiering ?? true;
    const enforceSSL = props.enforceSSL ?? true;
    const removalPolicy = props.removalPolicy ?? RemovalPolicy.RETAIN;
    const autoDeleteObjects = props.autoDeleteObjects ?? false;

    let serverAccessLogsBucket: s3.IBucket | undefined;
    if (serverAccessLogsEnabled) {
      const logsBucketName = props.serverAccessLogsBucketNameOverride || `${props.prefix}-access-logs`;
      serverAccessLogsBucket = s3.Bucket.fromBucketAttributes(this, 'AccessLogsBucket', {
        bucketName: logsBucketName,
        bucketArn: `arn:aws:s3:::${logsBucketName}`,
      });
    }

    const lifecycleRules: s3.LifecycleRule[] = props.lifecycleRules || [];

    if (applyDefaultLifecycleRules && !props.lifecycleRules) {
      const createDuration = (value: number, unit: string): Duration => {
        switch (unit) {
          case 'days':
            return Duration.days(value);
          case 'weeks':
            return Duration.days(value * 7);
          case 'months':
            return Duration.days(value * 31);
          case 'years':
            return Duration.days(value * 366);
          default:
            return Duration.days(value);
        }
      };

      const transitions: s3.Transition[] = [];
      if (enableIntelligentTiering) {
        transitions.push({
          storageClass: s3.StorageClass.INTELLIGENT_TIERING,
          transitionAfter: Duration.days(0),
        });
      }
      if (
        wdkDefaults?.deepArchiveTransitionEnabled &&
        wdkDefaults.deepArchiveTransitionValue &&
        wdkDefaults.deepArchiveTransitionUnit
      ) {
        transitions.push({
          storageClass: s3.StorageClass.DEEP_ARCHIVE,
          transitionAfter: createDuration(
            wdkDefaults.deepArchiveTransitionValue,
            wdkDefaults.deepArchiveTransitionUnit
          ),
        });
      }

      lifecycleRules.push({
        id: 'DefaultLifecyclePolicy',
        enabled: true,
        transitions: transitions.length > 0 ? transitions : undefined,
        expiration:
          wdkDefaults?.expirationEnabled && wdkDefaults.expirationValue && wdkDefaults.expirationUnit
            ? createDuration(wdkDefaults.expirationValue, wdkDefaults.expirationUnit)
            : undefined,
      });

      lifecycleRules.push({
        id: 'AbortIncompleteMultipartUpload',
        enabled: true,
        abortIncompleteMultipartUploadAfter: Duration.days(7),
      });

      if (versioned) {
        lifecycleRules.push({
          id: 'ExpireOldVersions',
          enabled: true,
          noncurrentVersionExpiration: Duration.days(90),
          noncurrentVersionTransitions: [
            {
              storageClass: s3.StorageClass.INFREQUENT_ACCESS,
              transitionAfter: Duration.days(30),
            },
          ],
        });
      }
    }

    this.bucket = new s3.Bucket(this, 'Bucket', {
      bucketName: props.bucketName,
      encryption: props.encryptionKey ? s3.BucketEncryption.KMS : s3.BucketEncryption.S3_MANAGED,
      encryptionKey: props.encryptionKey,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      versioned,
      removalPolicy,
      autoDeleteObjects,
      serverAccessLogsBucket,
      serverAccessLogsPrefix: props.serverAccessLogsPrefix || 'access-logs/',
      lifecycleRules,
      cors: props.cors,
      eventBridgeEnabled: props.eventBridgeEnabled ?? false,
      enforceSSL,
      minimumTLSVersion: 1.2,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      publicReadAccess: false,
      ...props.additionalProps,
    });
  }

  public grantRead(identity: Parameters<s3.Bucket['grantRead']>[0]) {
    return this.bucket.grantRead(identity);
  }

  public grantWrite(identity: Parameters<s3.Bucket['grantWrite']>[0]) {
    return this.bucket.grantWrite(identity);
  }

  public grantReadWrite(identity: Parameters<s3.Bucket['grantReadWrite']>[0]) {
    return this.bucket.grantReadWrite(identity);
  }

  public grantDelete(identity: Parameters<s3.Bucket['grantDelete']>[0]) {
    return this.bucket.grantDelete(identity);
  }

  public grantPut(identity: Parameters<s3.Bucket['grantPut']>[0]) {
    return this.bucket.grantPut(identity);
  }

  public addLifecycleRule(rule: s3.LifecycleRule) {
    this.bucket.addLifecycleRule(rule);
  }

  public addCorsRule(rule: s3.CorsRule) {
    this.bucket.addCorsRule(rule);
  }

  public get bucketArn(): string {
    return this.bucket.bucketArn;
  }

  public get bucketName(): string {
    return this.bucket.bucketName;
  }

  public get bucketDomainName(): string {
    return this.bucket.bucketDomainName;
  }

  public get bucketRegionalDomainName(): string {
    return this.bucket.bucketRegionalDomainName;
  }

  public get bucketWebsiteUrl(): string {
    return this.bucket.bucketWebsiteUrl;
  }
}
