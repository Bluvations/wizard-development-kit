import { Construct } from 'constructs';
import {
  aws_kinesis as kinesis,
  aws_kms as kms,
  aws_cloudwatch as cloudwatch,
  RemovalPolicy,
  Duration,
} from 'aws-cdk-lib';

/** Properties for the WdkKinesisStream construct. */
export interface WdkKinesisStreamProps {
  /** '{prefix}-{stage}' — reserved for naming conventions. */
  readonly prefix: string;
  readonly streamName: string;
  /** Custom KMS key; defaults to AWS-managed stream encryption. */
  readonly encryptionKey?: kms.IKey;
  /** @default kinesis.StreamMode.PROVISIONED */
  readonly streamMode?: kinesis.StreamMode;
  /** @default 1 (PROVISIONED mode only) */
  readonly shardCount?: number;
  /** @default Duration.hours(24); must be 24–8760 hours */
  readonly retentionPeriod?: Duration;
  /** @default RemovalPolicy.RETAIN */
  readonly removalPolicy?: RemovalPolicy;
  /** @default false (PROVISIONED mode only) */
  readonly enhancedMonitoring?: boolean;
  /** @default true (PROVISIONED mode only) */
  readonly createAlarms?: boolean;
}

/**
 * WdkKinesisStream — a best-practice Kinesis Data Stream: encryption,
 * validated retention, PROVISIONED/ON_DEMAND modes, CloudWatch alarms.
 */
export class WdkKinesisStream extends Construct {
  public readonly stream: kinesis.Stream;

  public readonly alarms?: {
    writeProvisionedThroughputExceeded?: cloudwatch.Alarm;
    readProvisionedThroughputExceeded?: cloudwatch.Alarm;
    getRecordsIteratorAgeMilliseconds?: cloudwatch.Alarm;
  };

  constructor(scope: Construct, id: string, props: WdkKinesisStreamProps) {
    super(scope, id);

    const streamMode = props.streamMode ?? kinesis.StreamMode.PROVISIONED;
    const shardCount = props.shardCount ?? 1;
    const retentionPeriod = props.retentionPeriod ?? Duration.hours(24);
    const removalPolicy = props.removalPolicy ?? RemovalPolicy.RETAIN;
    const enhancedMonitoring = props.enhancedMonitoring ?? false;
    const createAlarms = props.createAlarms ?? true;

    const retentionHours = retentionPeriod.toHours();
    if (retentionHours < 24 || retentionHours > 8760) {
      throw new Error(
        `Retention period must be between 24 hours and 8760 hours (365 days). Got: ${retentionHours} hours`
      );
    }
    if (streamMode === kinesis.StreamMode.PROVISIONED && shardCount < 1) {
      throw new Error('Shard count must be at least 1 for PROVISIONED mode');
    }

    this.stream = new kinesis.Stream(this, 'Stream', {
      streamName: props.streamName,
      encryption: props.encryptionKey ? kinesis.StreamEncryption.KMS : kinesis.StreamEncryption.MANAGED,
      encryptionKey: props.encryptionKey,
      streamMode,
      shardCount: streamMode === kinesis.StreamMode.PROVISIONED ? shardCount : undefined,
      retentionPeriod,
      removalPolicy,
    });

    if (enhancedMonitoring && streamMode === kinesis.StreamMode.PROVISIONED) {
      const cfnStream = this.stream.node.defaultChild as kinesis.CfnStream;
      cfnStream.addPropertyOverride('StreamModeDetails.StreamMode', 'PROVISIONED');
    }

    if (createAlarms && streamMode === kinesis.StreamMode.PROVISIONED) {
      this.alarms = this.createCloudWatchAlarms(props.streamName);
    }
  }

  private createCloudWatchAlarms(streamName: string) {
    const writeProvisionedThroughputExceeded = new cloudwatch.Alarm(
      this,
      'WriteProvisionedThroughputExceededAlarm',
      {
        alarmName: `${streamName}-write-throughput-exceeded`,
        alarmDescription: 'Alerts when write throughput is exceeded',
        metric: new cloudwatch.Metric({
          namespace: 'AWS/Kinesis',
          metricName: 'WriteProvisionedThroughputExceeded',
          dimensionsMap: { StreamName: streamName },
          statistic: 'Sum',
          period: Duration.minutes(5),
        }),
        threshold: 1,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }
    );

    const readProvisionedThroughputExceeded = new cloudwatch.Alarm(
      this,
      'ReadProvisionedThroughputExceededAlarm',
      {
        alarmName: `${streamName}-read-throughput-exceeded`,
        alarmDescription: 'Alerts when read throughput is exceeded',
        metric: new cloudwatch.Metric({
          namespace: 'AWS/Kinesis',
          metricName: 'ReadProvisionedThroughputExceeded',
          dimensionsMap: { StreamName: streamName },
          statistic: 'Sum',
          period: Duration.minutes(5),
        }),
        threshold: 1,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }
    );

    const getRecordsIteratorAgeMilliseconds = new cloudwatch.Alarm(this, 'IteratorAgeAlarm', {
      alarmName: `${streamName}-iterator-age-high`,
      alarmDescription: 'Alerts when iterator age is too high (processing lag)',
      metric: new cloudwatch.Metric({
        namespace: 'AWS/Kinesis',
        metricName: 'GetRecords.IteratorAgeMilliseconds',
        dimensionsMap: { StreamName: streamName },
        statistic: 'Maximum',
        period: Duration.minutes(5),
      }),
      threshold: 60000,
      evaluationPeriods: 2,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    return {
      writeProvisionedThroughputExceeded,
      readProvisionedThroughputExceeded,
      getRecordsIteratorAgeMilliseconds,
    };
  }

  public grantRead(grantee: Parameters<kinesis.Stream['grantRead']>[0]) {
    return this.stream.grantRead(grantee);
  }

  public grantWrite(grantee: Parameters<kinesis.Stream['grantWrite']>[0]) {
    return this.stream.grantWrite(grantee);
  }

  public grantReadWrite(grantee: Parameters<kinesis.Stream['grantReadWrite']>[0]) {
    return this.stream.grantReadWrite(grantee);
  }

  public get streamArn(): string {
    return this.stream.streamArn;
  }

  public get streamName(): string {
    return this.stream.streamName;
  }
}
