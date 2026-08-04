const conventional = [
  'build',
  'chore',
  'ci',
  'docs',
  'feat',
  'fix',
  'perf',
  'refactor',
  'revert',
  'style',
  'test',
];

export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    // KnowHub merge commits use `merge(<scope>): …` (docs/07-DEVOPS.md § Merging).
    // Kept as a first-class type so `git merge --no-ff` subjects pass the hook.
    'type-enum': [2, 'always', [...conventional, 'merge']],
  },
};
