import { Construct } from 'constructs';
import { WdkModule, WdkModuleProps } from '@bluvations/wizard-development-kit';

export interface {{MODULE_NAME_PASCAL}}StackProps extends WdkModuleProps {
  // Add custom properties for your module here.
}

/**
 * {{MODULE_NAME_PASCAL}} Module Stack.
 *
 * Reads cross-stack configuration via this.getInput(stack, property) and
 * publishes shareable outputs via this.createOutput(name, value, type, true).
 */
export class {{MODULE_NAME_PASCAL}}Stack extends WdkModule<{{MODULE_NAME_PASCAL}}StackProps> {
  constructor(scope: Construct, id: string, props: {{MODULE_NAME_PASCAL}}StackProps) {
    super(scope, id, props);
  }

  protected initialize(): void {
    // Example: read a value produced by another stack
    // const keyArn = this.getInput('foundation', 'EncryptionKeyArn');

    // Example: the foundation KMS key / access-logs bucket
    // const encryptionKey = this.getFoundationEncryptionKey();
    // const prefix = this.getPrefix(); // '{prefixName}-{stageName}'

    // Example: a WdkS3 bucket with best-practice defaults
    // const bucket = new WdkS3(this, 'DataBucket', {
    //   prefix: prefix,
    //   bucketName: `${prefix}-{{MODULE_NAME_KEBAB}}-data`,
    //   encryptionKey,
    // });

    // Example: publish outputs for other modules (shareable = true)
    // this.createOutput('DataBucketName', bucket.bucketName, 'string', true);

    // TODO: Implement your module resources here.
  }
}
