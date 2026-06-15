const fs = require('fs-extra');
const path = require('path');
const { Pool } = require('pg');

const dbPassword = process.env.DB_PASSWORD;
if (!dbPassword) {
  throw new Error('Missing required environment variable: DB_PASSWORD');
}

// Configurações do Banco de Dados (usando defaults do .env)
const pool = new Pool({
  user: process.env.DB_USER || 'whatabotz',
  host: process.env.DB_HOST || 'db',
  database: process.env.DB_NAME || 'whatabotz_data',
  password: dbPassword,
  port: parseInt(process.env.DB_PORT) || 5432,
});

const CONFIG_DIR = path.join(__dirname, '../../config');

const migrate = async () => {
  console.log('🚀 Iniciando migração de configurações...');
  
  try {
    const files = [
      { path: 'company.json', category: 'company', key: 'principal' },
      { path: 'menu.json', category: 'menu', key: 'principal' },
      { path: 'services.json', category: 'services', key: 'principal' },
      { path: 'intents.json', category: 'intents', key: 'principal' },
      { path: 'services/ai.json', category: 'ai', key: 'config' },
      { path: 'triggers/tech.json', category: 'triggers', key: 'tech' },
      { path: 'messages/greetings.json', category: 'messages', key: 'greetings' },
      { path: 'messages/fim_fluxo.json', category: 'messages', key: 'fim_fluxo' },
      { path: 'messages/fallbacks.json', category: 'messages', key: 'fallbacks' }
    ];

    // Carregamento dinâmico de fluxos
    const flowsPath = path.join(CONFIG_DIR, 'flows');
    if (await fs.pathExists(flowsPath)) {
      const flowFiles = await fs.readdir(flowsPath);
      for (const file of flowFiles) {
        if (file.endsWith('.json')) {
          files.push({
            path: `flows/${file}`,
            category: 'flows',
            key: file.replace('.json', '')
          });
        }
      }
    }

    for (const item of files) {
      const filePath = path.join(CONFIG_DIR, item.path);
      if (await fs.pathExists(filePath)) {
        const content = await fs.readJson(filePath);
        console.log(`📦 Migrando ${item.path} -> DB [${item.category}:${item.key}]`);
        
        await pool.query(`
          INSERT INTO settings (category, key, value)
          VALUES ($1, $2, $3)
          ON CONFLICT (category, key) DO UPDATE SET
            value = EXCLUDED.value,
            updated_at = CURRENT_TIMESTAMP
        `, [item.category, item.key, JSON.stringify(content)]);
      }
    }

    console.log('✅ Migração concluída com sucesso!');
  } catch (error) {
    console.error('❌ Erro na migração:', error);
  } finally {
    await pool.end();
  }
};

migrate();
