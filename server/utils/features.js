function readFlag(name) {
  const value = process.env[name];
  if (!value) return false;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function notificationsEnabled() {
  return readFlag('NOTIFICATIONS_ENABLED');
}

function messagingEnabled() {
  return readFlag('MESSAGING_ENABLED');
}

function getFeatureFlags() {
  return {
    notificationsEnabled: notificationsEnabled(),
    messagingEnabled: messagingEnabled(),
  };
}

function requireNotificationsEnabled(req, res, next) {
  if (!notificationsEnabled()) return res.status(404).json({ error: 'Not found.' });
  next();
}

function requireMessagingEnabled(req, res, next) {
  if (!messagingEnabled()) return res.status(404).json({ error: 'Not found.' });
  next();
}

module.exports = {
  getFeatureFlags,
  messagingEnabled,
  notificationsEnabled,
  requireMessagingEnabled,
  requireNotificationsEnabled,
};
