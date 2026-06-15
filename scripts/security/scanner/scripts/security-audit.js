#!/usr/bin/env node

/**
 * ShadowSec Enhanced Security Auditor
 * Focus: IA prompt injection, WhatsApp session protection, DB safety, secrets leakage
 * Note: Heuristic + lightweight static analysis (SAST-lite)
 */

const fs = require('fs');
const path = require('path');
const url = require('url');

const root = path.resolve(process.argv[2] || '.');

const exts = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs']);

const findings = [];

const IGNORED_DIRS = new Set([
  'node_modules', '.git', '.next', 'dist', 'build', 'coverage',
  '.wwebjs_auth', '.wwebjs_cache', '.super', 'keygen', 'pgdata', 'scratch'
]);

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;

  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (IGNORED_DIRS.has(entry.name)) continue;

      const p = path.join(dir, entry.name);

      if (entry.isDirectory()) walk(p, out);
      else out.push(p);
    }
  } catch (_) {}

  return out;
}

function addFinding(f) {
  findings.push(f);
}

// ---------------- FRAMEWORK DETECTION ----------------

function detectFramework(files) {
  const rels = files.map(f => path.relative(root, f));

  const hasNext = rels.some(f => /next\.config\./.test(f));
  const hasApp = rels.some(f => /app\//.test(f));
  const hasPages = rels.some(f => /pages\//.test(f));
  const hasVite = rels.some(f => /vite\.config\./.test(f));

  if (hasNext && hasApp) return 'nextjs-app-router';
  if (hasNext && hasPages) return 'nextjs-pages-router';
  if (hasNext) return 'nextjs';
  if (hasVite) return 'react-spa';

  return 'javascript-app';
}

// ---------------- HELPERS ----------------

function isUserInput(text) {
  return /(req\.(body|query|params)|searchParams|headers|userInput|prompt)/.test(text);
}

function hasLLMCall(text) {
  return /(openai|anthropic|claude|gemini|responses\.create|chat\.completions)/i.test(text);
}

function extractUrls(text) {
  const matches = text.match(/https?:\/\/[^"]+/g);
  return matches || [];
}

function isUnsafeUrl(u) {
  try {
    const parsed = new url.URL(u);

    const blockedHosts = [
      'localhost', '127.0.0.1', '0.0.0.0',
      'metadata.google.internal',
      '169.254.169.254'
    ];

    return blockedHosts.includes(parsed.hostname);
  } catch {
    return true;
  }
}

// ---------------- SCAN CORE ----------------

function scanText(file, text) {
  const rel = path.relative(root, file);

  // ---------------- XSS ----------------

  if (/dangerouslySetInnerHTML/.test(text)) {
    addFinding({
      title: 'Unsafe HTML rendering (XSS risk)',
      severity: 'high',
      confidence: 'medium',
      evidence: 'dangerouslySetInnerHTML usage detected',
      affectedFiles: [rel],
      recommendedFix: 'Sanitize HTML using DOMPurify or strict whitelist rendering'
    });
  }

  // ---------------- SECRET STORAGE ----------------

  if (/localStorage|sessionStorage/.test(text) && /(token|jwt|auth|session)/i.test(text)) {
    addFinding({
      title: 'Token stored in insecure browser storage',
      severity: 'high',
      confidence: 'medium',
      evidence: 'localStorage/sessionStorage with auth data',
      affectedFiles: [rel],
      recommendedFix: 'Use httpOnly secure cookies for sessions'
    });
  }

  // ---------------- ENV LEAK ----------------

  if (/process\.env\./.test(text) && /NEXT_PUBLIC_/.test(text) && /(key|secret|token)/i.test(text)) {
    addFinding({
      title: 'Possible secret exposure in client bundle',
      severity: 'critical',
      confidence: 'medium',
      evidence: 'NEXT_PUBLIC used with sensitive naming',
      affectedFiles: [rel],
      recommendedFix: 'Never expose secrets via NEXT_PUBLIC variables'
    });
  }

  // ---------------- SQL INJECTION ----------------

  if ((/SELECT|INSERT|UPDATE|DELETE/.test(text) && /\$\{/.test(text)) ||
      /(queryRawUnsafe|sequelize\.query|knex\.raw)/.test(text)) {
    addFinding({
      title: 'SQL injection risk detected',
      severity: 'critical',
      confidence: 'medium',
      evidence: 'Interpolated SQL or unsafe query method',
      affectedFiles: [rel],
      recommendedFix: 'Use parameterized queries only'
    });
  }

  // ---------------- INPUT VALIDATION ----------------

  if (isUserInput(text) && /(route|api|handler|controller)/i.test(rel) &&
      !/(zod|yup|joi|valibot|parse|schema)/.test(text)) {
    addFinding({
      title: 'Unvalidated user input at boundary',
      severity: 'high',
      confidence: 'low',
      evidence: 'User input detected without schema validation',
      affectedFiles: [rel],
      recommendedFix: 'Validate input using schema validation (Zod/Joi)'
    });
  }

  // ---------------- LLM PROMPT INJECTION ----------------

  if (hasLLMCall(text) && isUserInput(text)) {
    addFinding({
      title: 'LLM prompt injection exposure',
      severity: 'critical',
      confidence: 'high',
      evidence: 'User input flows into LLM call',
      affectedFiles: [rel],
      recommendedFix: 'Separate system prompt, sanitize input, enforce tool allowlist, apply prompt firewall'
    });
  }

  // ---------------- SSRF ----------------

  const urls = extractUrls(text);

  for (const u of urls) {
    if (isUnsafeUrl(u) && isUserInput(text)) {
      addFinding({
        title: 'SSRF risk detected',
        severity: 'critical',
        confidence: 'medium',
        evidence: `Unsafe URL: ${u}`,
        affectedFiles: [rel],
        recommendedFix: 'Allowlist external domains and block internal IP ranges'
      });
    }
  }

  // ---------------- WHATSAPP SESSION LEAK ----------------

  if (/\.wwebjs_auth|whatsapp|Baileys|session/i.test(text) && /(route|api|public|static)/i.test(rel)) {
    addFinding({
      title: 'WhatsApp session exposure risk',
      severity: 'critical',
      confidence: 'high',
      evidence: 'WhatsApp session artifacts referenced in exposed layer',
      affectedFiles: [rel],
      recommendedFix: 'Isolate session storage outside public scope and encrypt at rest'
    });
  }

  // ---------------- DATABASE SAFETY ----------------

  if (/mongoose|prisma|sequelize|mysql|postgres/.test(text)) {
    if (/\$\{.*\}/.test(text) || /req\.(body|query|params)/.test(text)) {
      addFinding({
        title: 'Database query injection risk',
        severity: 'critical',
        confidence: 'medium',
        evidence: 'User input may reach DB layer directly',
        affectedFiles: [rel],
        recommendedFix: 'Use ORM safe queries and strict parameter binding'
      });
    }
  }

  // ---------------- SECRETS ----------------

  if (/(sk_live_|AIza|xox[baprs]-|PRIVATE KEY|JWT_SECRET|API_KEY)/.test(text)) {
    addFinding({
      title: 'Hardcoded secret detected',
      severity: 'critical',
      confidence: 'high',
      evidence: 'Secret-like pattern found in source code',
      affectedFiles: [rel],
      recommendedFix: 'Move secrets to secure environment variables and rotate immediately'
    });
  }
}

// ---------------- EXECUTION ----------------

const allFiles = walk(root).filter(f => exts.has(path.extname(f)));

const framework = detectFramework(allFiles);

for (const file of allFiles) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    scanText(file, text);
  } catch (_) {}
}

const summary = findings.reduce((acc, f) => {
  acc.total++;
  acc[f.severity] = (acc[f.severity] || 0) + 1;
  return acc;
}, { total: 0, critical: 0, high: 0, medium: 0, low: 0 });

console.log(JSON.stringify({ framework, root, summary, findings }, null, 2));
