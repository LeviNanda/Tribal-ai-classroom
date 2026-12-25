require('dotenv').config();
const { validateEnv } = require('./lib/env');
const logger = require('./lib/logger');

const { problems, warnings } = validateEnv();
warnings.forEach(w => logger.warn('env.warning', { warning: w }));
if (problems.length) {
  problems.forEach(p => logger.error('env.problem', { problem: p }));
  process.exit(1);
}

const { connect } = require('./config/db');
const app = require('./app');

connect()
  .then(async () => {
    const { ensureDefaultClasses } = require('./lib/default-classes');
    const added = await ensureDefaultClasses();
    if (added) logger.info('classes.defaults_created', { added });
    const port = process.env.PORT || 3000;
    app.listen(port, () => logger.info('server.started', { port }));
  })
  .catch(e => {
    logger.error('server.db_connect_failed', { error: e.message });
    process.exit(1);
  });
