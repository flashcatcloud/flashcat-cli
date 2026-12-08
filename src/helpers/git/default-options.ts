export const DEFAULT_GIT_OPTIONS = {
  binary: 'git',
  // simple-git 4 strips GIT_* variables from the inherited environment by default.
  // Keep the ones that select the repository, for checkouts with an external Git directory.
  allowEnvironment: ['GIT_DIR', 'GIT_WORK_TREE'],
}
