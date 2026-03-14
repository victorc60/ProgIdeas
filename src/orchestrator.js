import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { generateChanges } from './openai.js';
import {
  createBranch,
  updateFiles,
  createPullRequest,
} from './github.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Simple in-memory task tracking by chatId
// { [chatId: string]: { status: string, lastPrUrl?: string } }
const taskState = new Map();

function setTaskState(chatId, state) {
  taskState.set(chatId, { ...(taskState.get(chatId) || {}), ...state });
}

export function getTaskStatus(chatId) {
  const entry = taskState.get(chatId);
  return entry ? entry.status : null;
}

async function loadProjectContext() {
  const contextPath = path.join(__dirname, 'project-context.md');
  try {
    const content = await fs.readFile(contextPath, 'utf8');
    return content;
  } catch (error) {
    console.warn('project-context.md not found or unreadable:', error.message);
    return '';
  }
}

async function loadAllowedPaths() {
  const configPath = path.join(__dirname, '..', 'config', 'allowedPaths.json');
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      console.warn('allowedPaths.json must contain an array of strings.');
      return [];
    }
    return parsed;
  } catch (error) {
    console.warn('allowedPaths.json not found or unreadable:', error.message);
    return [];
  }
}

export async function processTask({ description, chatId }) {
  setTaskState(chatId, { status: 'preparing' });

  const [context, allowedPaths] = await Promise.all([
    loadProjectContext(),
    loadAllowedPaths(),
  ]);

  setTaskState(chatId, { status: 'generating_changes' });

  const aiResult = await generateChanges({
    description,
    context,
    allowedPaths,
  });

  const {
    files = [],
    commitMessage,
    prTitle,
    prBody,
    baseBranchName,
  } = aiResult;

  if (!files.length) {
    throw new Error('OpenAI did not return any files to change.');
  }

  const branchBase = baseBranchName || process.env.BASE_BRANCH || 'main';
  const safeBranchNamePart = description
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'auto-change';
  const timestamp = Date.now();
  const newBranchName = `bot/${safeBranchNamePart}-${timestamp}`;

  setTaskState(chatId, { status: 'creating_branch' });

  await createBranch(branchBase, newBranchName);

  setTaskState(chatId, { status: 'updating_files' });

  await updateFiles(newBranchName, files, commitMessage || 'chore: apply changes from Telegram bot');

  setTaskState(chatId, { status: 'creating_pr' });

  const prTitleFinal = prTitle || `Bot: ${description.slice(0, 60)}`;
  const prBodyFinal = prBody || [
    'Автоматически создано телеграм-ботом.',
    '',
    'Описание задачи:',
    description,
  ].join('\n');

  const pr = await createPullRequest(newBranchName, prTitleFinal, prBodyFinal, branchBase);

  const result = {
    prUrl: pr.html_url,
    number: pr.number,
    files,
    title: pr.title,
  };

  setTaskState(chatId, {
    status: 'pr_created',
    lastPrUrl: result.prUrl,
  });

  return result;
}

