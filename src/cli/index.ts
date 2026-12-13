#!/usr/bin/env node
import { Command } from 'commander';
import { createInitCommand } from './commands/init';
import { createAddStageCommand } from './commands/add-stage';
import { createCreateModuleCommand } from './commands/create-module';
import { createAddModuleCommand } from './commands/add-module';
import { createConfigureCommand } from './commands/configure';
import { createSynthCommand, createDeployCommand, createAllCommand } from './commands/synth';
import { createDoctorCommand } from './commands/doctor';
import { createDestroyCommand } from './commands/destroy';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const packageJson = require('../../package.json');

const program = new Command();

program
  .name('conjure')
  .description('Wizard Development Kit — deploy Conjure CX module repos across stages ✨')
  .version(packageJson.version, '-v, --version', 'Output the current version')
  .helpOption('-h, --help', 'Display help for command');

program.addCommand(createInitCommand());
program.addCommand(createAddStageCommand());
program.addCommand(createCreateModuleCommand());
program.addCommand(createAddModuleCommand());
program.addCommand(createConfigureCommand());
program.addCommand(createSynthCommand());
program.addCommand(createAllCommand('synth'));
program.addCommand(createDeployCommand());
program.addCommand(createAllCommand('deploy'));
program.addCommand(createDoctorCommand());
program.addCommand(createDestroyCommand());

program.action(() => {
  console.log("✨ Hello from the Wizard Development Kit! The conjure has begun. ✨");
  console.log("\nRun 'conjure --help' to see available commands.");
});

program.parse(process.argv);
