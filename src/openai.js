import dotenv from 'dotenv';
import axios from 'axios';

dotenv.config();

const { OPENAI_API_KEY } = process.env;

if (!OPENAI_API_KEY) {
  console.error('OPENAI_API_KEY is not set. Please configure your .env file.');
}

const OPENAI_API_URL = 'https://api.openai.com/v1/chat/completions';

export async function generateChanges({ description, context, allowedPaths }) {
  const systemPrompt = [
    'Ты помощник-разработчик, который генерирует изменения в коде для GitHub репозитория.',
    'Ты должен возвращать результат строго в формате JSON.',
    '',
    'Тебе даётся:',
    '- Описание задачи от пользователя (description)',
    '- Текстовый контекст проекта (context)',
    '- Список разрешённых директорий (allowedPaths)',
    '',
    'ТВОЯ ЗАДАЧА:',
    '1. Продумать необходимые изменения кода в рамках *ТОЛЬКО* разрешённых директорий.',
    '2. Сформировать итоговый JSON следующей структуры:',
    '{',
    '  "files": [',
    '    { "path": "src/commands/example.js", "content": "// полный новый контент файла" }',
    '  ],',
    '  "commitMessage": "краткое сообщение коммита",',
    '  "prTitle": "осмысленное название PR",',
    '  "prBody": "расширенное описание PR в Markdown",',
    '  "baseBranchName": "опционально: имя ветки-основы (например, main)"',
    '}',
    '',
    'Требования:',
    '- ВСЕ пути в "files" должны начинаться с одной из разрешённых директорий из allowedPaths.',
    '- Не предлагай изменения в чувствительных частях проекта (платёжная логика, .env, .github/workflows и т.п.), даже если они не перечислены явно.',
    '- Содержимое "content" — это полный актуальный текст файла (не diff).',
    '- Придерживайся чистого кода, используй современный JavaScript/TypeScript стиль.',
  ].join('\n');

  const userPrompt = [
    'DESCRIPTION:',
    description,
    '',
    'PROJECT CONTEXT:',
    context || '(нет контекста)',
    '',
    'ALLOWED PATHS:',
    JSON.stringify(allowedPaths || []),
  ].join('\n');

  const response = await axios.post(
    OPENAI_API_URL,
    {
      model: 'gpt-4.1-mini',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.2,
      response_format: { type: 'json_object' },
    },
    {
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      timeout: 120000,
    },
  );

  const content = response.data.choices?.[0]?.message?.content;

  if (!content) {
    throw new Error('OpenAI response is empty');
  }

  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    console.error('Failed to parse OpenAI JSON:', content);
    throw new Error('Failed to parse OpenAI JSON response');
  }

  if (!Array.isArray(parsed.files)) {
    parsed.files = [];
  }

  // Ensure allowed paths constraint
  if (Array.isArray(allowedPaths) && allowedPaths.length) {
    parsed.files = parsed.files.filter((file) =>
      allowedPaths.some((allowed) => file.path && file.path.startsWith(allowed)),
    );
  }

  return parsed;
}

