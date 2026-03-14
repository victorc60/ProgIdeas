import dotenv from 'dotenv';
import { Octokit } from '@octokit/rest';

dotenv.config();

const {
  GITHUB_TOKEN,
  REPO_OWNER,
  REPO_NAME,
  BASE_BRANCH = 'main',
} = process.env;

if (!GITHUB_TOKEN || !REPO_OWNER || !REPO_NAME) {
  console.error('GITHUB_TOKEN, REPO_OWNER и REPO_NAME должны быть заданы в .env.');
}

const octokit = new Octokit({
  auth: GITHUB_TOKEN,
  userAgent: 'prog-bot-github-pr-telegram',
});

export async function getFileContent(path, ref = BASE_BRANCH) {
  const { data } = await octokit.repos.getContent({
    owner: REPO_OWNER,
    repo: REPO_NAME,
    path,
    ref,
  });

  if (!('content' in data)) {
    throw new Error(`Unexpected content type for ${path}`);
  }

  const buff = Buffer.from(data.content, data.encoding || 'base64');
  return buff.toString('utf8');
}

export async function createBranch(baseBranch, newBranch) {
  const base = baseBranch || BASE_BRANCH;

  // Get SHA of base branch
  const { data: baseRef } = await octokit.git.getRef({
    owner: REPO_OWNER,
    repo: REPO_NAME,
    ref: `heads/${base}`,
  });

  const baseSha = baseRef.object.sha;

  // Create new ref
  await octokit.git.createRef({
    owner: REPO_OWNER,
    repo: REPO_NAME,
    ref: `refs/heads/${newBranch}`,
    sha: baseSha,
  });
}

export async function updateFiles(branch, files, commitMessage) {
  if (!files || !files.length) {
    throw new Error('updateFiles called with empty files array');
  }

  // 1. Get current branch ref
  const { data: refData } = await octokit.git.getRef({
    owner: REPO_OWNER,
    repo: REPO_NAME,
    ref: `heads/${branch}`,
  });

  const latestCommitSha = refData.object.sha;

  // 2. Get commit to retrieve base tree
  const { data: commitData } = await octokit.git.getCommit({
    owner: REPO_OWNER,
    repo: REPO_NAME,
    commit_sha: latestCommitSha,
  });

  const baseTreeSha = commitData.tree.sha;

  // 3. Create blobs for each file
  const treeItems = [];

  for (const file of files) {
    const { path, content } = file;
    if (!path) {
      // Skip invalid entries
      // eslint-disable-next-line no-continue
      continue;
    }

    const { data: blob } = await octokit.git.createBlob({
      owner: REPO_OWNER,
      repo: REPO_NAME,
      content,
      encoding: 'utf-8',
    });

    treeItems.push({
      path,
      mode: '100644',
      type: 'blob',
      sha: blob.sha,
    });
  }

  if (!treeItems.length) {
    throw new Error('No valid files to update.');
  }

  // 4. Create new tree
  const { data: tree } = await octokit.git.createTree({
    owner: REPO_OWNER,
    repo: REPO_NAME,
    base_tree: baseTreeSha,
    tree: treeItems,
  });

  // 5. Create commit
  const { data: newCommit } = await octokit.git.createCommit({
    owner: REPO_OWNER,
    repo: REPO_NAME,
    message: commitMessage,
    tree: tree.sha,
    parents: [latestCommitSha],
  });

  // 6. Update branch ref to point to new commit
  await octokit.git.updateRef({
    owner: REPO_OWNER,
    repo: REPO_NAME,
    ref: `heads/${branch}`,
    sha: newCommit.sha,
    force: false,
  });
}

export async function createPullRequest(branch, title, body, baseBranch) {
  const base = baseBranch || BASE_BRANCH;

  const { data: pr } = await octokit.pulls.create({
    owner: REPO_OWNER,
    repo: REPO_NAME,
    title,
    head: branch,
    base,
    body,
  });

  return pr;
}

export async function mergePullRequest(number) {
  const { data: pr } = await octokit.pulls.get({
    owner: REPO_OWNER,
    repo: REPO_NAME,
    pull_number: number,
  });

  const baseBranch = pr.base.ref;

  await octokit.pulls.merge({
    owner: REPO_OWNER,
    repo: REPO_NAME,
    pull_number: number,
    merge_method: 'squash',
  });

  return { baseBranch };
}

export async function closePullRequest(number) {
  await octokit.pulls.update({
    owner: REPO_OWNER,
    repo: REPO_NAME,
    pull_number: number,
    state: 'closed',
  });
}

