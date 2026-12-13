// Optional guided-setup hook for this module (ESM).
// Export any subset of: beforeStep, validate, afterSetup.
// Delete this file (and the "hook" key in module-config.json) if unused.
//
// ctx = {
//   moduleName, moduleDir, stage, prefix, account, region, awsProfile,
//   credentials,           // provider for the stage profile (or undefined)
//   answers,               // read-only snapshot of answers so far
//   ui: { info, warn, success, note(title, lines), table(rows) }
// }

export async function beforeStep(stepId, ctx) {
  // Example: skip a step, seed defaults, or set answers without prompting.
  // if (stepId === 'basics') {
  //   return { defaults: { nameSuffix: '-x1' }, notes: ['Using a suffix for this stage.'] };
  // }
}

export async function validate(propertyName, value, ctx) {
  // Return true or an error string. Async AWS lookups are allowed here.
  // if (propertyName === 'nameSuffix' && value === 'reserved') return 'That suffix is reserved';
  return true;
}

export async function afterSetup(ctx) {
  // return { set: { derivedKey: 'computed from ' + ctx.answers.nameSuffix } };
}
