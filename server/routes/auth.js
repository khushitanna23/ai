const express = require('express');
const router = express.Router();
const { signFounderToken, requireFounderAuth } = require('../middleware/auth');

const getFounderCredentials = () => ({
  userId: process.env.FOUNDER_USER_ID || 'vendaco',
  password: process.env.FOUNDER_PASSWORD || 'vedanco@123',
});

// POST /api/auth/login - Authenticate founder/admin user
router.post('/login', (req, res) => {
  const { userId, id, username, password } = req.body || {};
  const submittedId = String(userId || id || username || '').trim();
  const submittedPass = String(password || '');

  const expected = getFounderCredentials();

  if (!submittedId || !submittedPass) {
    return res.status(400).json({
      success: false,
      message: 'Please provide both User ID and Password.',
    });
  }

  if (submittedId !== expected.userId || submittedPass !== expected.password) {
    return res.status(401).json({
      success: false,
      message: 'Invalid User ID or Password.',
    });
  }

  const user = {
    id: expected.userId,
    role: 'Founder / Operations Admin',
    loginAt: new Date().toISOString(),
  };

  const token = signFounderToken(user);

  return res.json({
    success: true,
    message: 'Login successful.',
    token,
    user,
  });
});

// GET /api/auth/me - Validate active founder token
router.get('/me', requireFounderAuth, (req, res) => {
  return res.json({
    success: true,
    user: {
      id: req.founderUser.id,
      role: req.founderUser.role,
    },
  });
});

module.exports = router;
