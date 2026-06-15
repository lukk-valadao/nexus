/**
 * Authentication Routes
 * Login, token refresh, logout
 */

const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { validateBody } = require('../middleware/validationMiddleware');
const { authLoginSchema } = require('../schemas/validations');
const router = express.Router();

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('Missing required environment variable: JWT_SECRET');
}

// Hardcoded admin for now - TODO: Move to database
const ADMIN_CREDENTIALS = {
  username: process.env.ADMIN_USERNAME || 'admin',
  passwordHash: process.env.ADMIN_PASSWORD_HASH, // Pre-computed with bcrypt
};

// Helper: Generate password hash (RUN ONCE)
// bcrypt.hash('admin_password_123', 10).then(hash => console.log(hash));
// Store hash in ADMIN_PASSWORD_HASH

/**
 * POST /api/auth/login
 * Login com credenciais
 */
router.post('/api/auth/login',
  validateBody(authLoginSchema),
  async (req, res) => {
    try {
      const { login, password } = req.validatedBody;

      // Validar credenciais
      if (!ADMIN_CREDENTIALS.passwordHash) {
        return res.status(500).json({
          error: 'Authentication not configured',
          code: 'AUTH_NOT_CONFIGURED',
        });
      }

      if (login !== ADMIN_CREDENTIALS.username) {
        return res.status(401).json({
          error: 'Invalid credentials',
          code: 'INVALID_CREDENTIALS',
        });
      }

      // Verify password with bcrypt
      const passwordValid = await bcrypt.compare(
        password,
        ADMIN_CREDENTIALS.passwordHash
      );

      if (!passwordValid) {
        return res.status(401).json({
          error: 'Invalid credentials',
          code: 'INVALID_CREDENTIALS',
        });
      }

      // Generate JWT token
      const token = jwt.sign(
        {
          username: login,
          role: 'admin',
          iat: Math.floor(Date.now() / 1000),
        },
        JWT_SECRET,
        { expiresIn: '8h' }
      );

      // Log successful login
      console.log(`[AUTH] Successful login: ${login}`);

      return res.json({
        token,
        user: {
          username: login,
          role: 'admin',
        },
        expiresIn: '8h',
      });
    } catch (error) {
      console.error('[AUTH] Login error:', error);
      return res.status(500).json({
        error: 'Login failed',
        code: 'LOGIN_FAILED',
      });
    }
  }
);

/**
 * POST /api/auth/refresh
 * Refresh token expirado (se ainda não muito velho)
 */
router.post('/api/auth/refresh', (req, res) => {
  try {
    const { token } = req.body;

    if (!token) {
      return res.status(400).json({
        error: 'Token required',
        code: 'NO_TOKEN',
      });
    }

    // Verify token (allow expired)
    const decoded = jwt.verify(token, JWT_SECRET, { ignoreExpiration: true });

    // Check if token is not too old (e.g., more than 30 days)
    const issuedAt = decoded.iat;
    const nowSeconds = Math.floor(Date.now() / 1000);
    const secondsSinceIssue = nowSeconds - issuedAt;
    const daysSinceIssue = secondsSinceIssue / (24 * 60 * 60);

    if (daysSinceIssue > 30) {
      return res.status(403).json({
        error: 'Token is too old to refresh',
        code: 'TOKEN_TOO_OLD',
      });
    }

    // Generate new token
    const newToken = jwt.sign(
      {
        username: decoded.username,
        role: decoded.role,
        iat: Math.floor(Date.now() / 1000),
      },
      JWT_SECRET,
      { expiresIn: '8h' }
    );

    return res.json({
      token: newToken,
      expiresIn: '8h',
    });
  } catch (error) {
    console.error('[AUTH] Token refresh error:', error.message);

    if (error.name === 'JsonWebTokenError') {
      return res.status(403).json({
        error: 'Invalid token',
        code: 'INVALID_TOKEN',
      });
    }

    return res.status(500).json({
      error: 'Token refresh failed',
      code: 'REFRESH_FAILED',
    });
  }
});

/**
 * POST /api/auth/logout
 * Logout (clean-up no frontend)
 */
router.post('/api/auth/logout', (req, res) => {
  // Token-based auth, logout é apenas cleanup no frontend
  // Pode implementar token blacklist se necessário
  res.json({
    message: 'Logged out successfully',
    code: 'LOGOUT_SUCCESS',
  });
});

module.exports = router;
