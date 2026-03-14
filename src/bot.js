import dotenv from 'dotenv';
import TelegramBot from 'node-telegram-bot-api';
import { processTask, getTaskStatus } from './orchestrator.js';
import { mergePullRequest, closePullRequest } from './github.js';

dotenv.config();

const {
  TELEGRAM_BOT_TOKEN,
} = process.env;

if (!TELEGRAM_BOT_TOKEN) {
  console.error('TELEGRAM_BOT_TOKEN is not set. Please configure your .env file.');
  process.exit(1);
}

const bot = new TelegramBot(TELEGRAM_BOT_TOKEN, { polling: true });

// In-memory task status per chat for simple MVP
// { [chatId: string]: { status: string, lastMessage?: string } }
const chatTasks = new Map();

function setChatStatus(chatId, status, lastMessage) {
  chatTasks.set(chatId, { status, lastMessage });
}

bot.onText(/^\/task (.+)$/s, async (msg, match) => {
  const chatId = msg.chat.id;
  const description = (match && match[1]) ? match[1].trim() : '';

  if (!description) {
    await bot.sendMessage(chatId, 'Пожалуйста, укажи описание задачи: `/task обнови обработчик ошибок в сервисе X`', {
      parse_mode: 'Markdown',
    });
    return;
  }

  setChatStatus(chatId, 'processing', 'Идёт генерация изменений и создание PR...');

  await bot.sendMessage(
    chatId,
    'Принял задачу ✅\nНачинаю генерацию изменений и подготовку Pull Request. Это может занять немного времени.',
  );

  try {
    const result = await processTask({
      description,
      chatId,
    });

    const { prUrl, files, title } = result;

    setChatStatus(chatId, 'pr_created', `PR создан: ${prUrl}`);

    const filesList = files && files.length
      ? files.map((f) => `- \`${f.path}\``).join('\n')
      : 'Нет изменённых файлов (проверь логи сервера).';

    const message = [
      'Готово! ✨',
      '',
      `*Название PR*: ${title}`,
      `*Ссылка*: ${prUrl}`,
      '',
      '*Изменённые файлы:*',
      filesList,
    ].join('\n');

    await bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
  } catch (error) {
    console.error('Error while processing /task:', error);
    setChatStatus(chatId, 'failed', 'Возникла ошибка при обработке задачи.');

    await bot.sendMessage(
      chatId,
      'Произошла ошибка при обработке задачи. Подробности см. в логах сервера. Попробуй ещё раз или скорректируй описание задачи.',
    );
  }
});

bot.onText(/^\/status$/, async (msg) => {
  const chatId = msg.chat.id;
  const stored = chatTasks.get(chatId);

  if (!stored) {
    await bot.sendMessage(chatId, 'Пока нет активных задач для этого чата.');
    return;
  }

  const orchestratorStatus = getTaskStatus(chatId);
  const effectiveStatus = orchestratorStatus || stored.status;
  const lastMessage = stored.lastMessage || 'Нет дополнительной информации.';

  const text = [
    '*Статус задачи*',
    `Текущее состояние: \`${effectiveStatus}\``,
    '',
    lastMessage,
  ].join('\n');

  await bot.sendMessage(chatId, text, { parse_mode: 'Markdown' });
});

bot.onText(/^\/merge (\d+)$/, async (msg, match) => {
  const chatId = msg.chat.id;
  const number = match && match[1] ? Number(match[1]) : null;

  if (!number) {
    await bot.sendMessage(chatId, 'Пожалуйста, укажи номер PR: `/merge 42`');
    return;
  }

  await bot.sendMessage(chatId, `Пробую слить Pull Request #${number}...`);

  try {
    const result = await mergePullRequest(number);

    await bot.sendMessage(
      chatId,
      `Pull Request #${number} успешно слит в ветку \`${result.baseBranch}\`.`,
      { parse_mode: 'Markdown' },
    );
  } catch (error) {
    console.error('Error while merging PR:', error);
    await bot.sendMessage(
      chatId,
      `Не удалось слить Pull Request #${number}. Проверь права доступа и статус PR.`,
    );
  }
});

bot.onText(/^\/close (\d+)$/, async (msg, match) => {
  const chatId = msg.chat.id;
  const number = match && match[1] ? Number(match[1]) : null;

  if (!number) {
    await bot.sendMessage(chatId, 'Пожалуйста, укажи номер PR: `/close 42`');
    return;
  }

  await bot.sendMessage(chatId, `Пробую закрыть Pull Request #${number} без слияния...`);

  try {
    await closePullRequest(number);
    await bot.sendMessage(chatId, `Pull Request #${number} успешно закрыт без слияния.`);
  } catch (error) {
    console.error('Error while closing PR:', error);
    await bot.sendMessage(
      chatId,
      `Не удалось закрыть Pull Request #${number}. Проверь права доступа и статус PR.`,
    );
  }
});

bot.on('polling_error', (error) => {
  console.error('Polling error:', error);
});

console.log('Telegram bot is running (polling mode)...');
