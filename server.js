
require('dotenv').config();
const express = require('express');
const path = require('path');
const mongoose = require('mongoose');
const session = require('express-session');
const connectMongo = require('connect-mongo');
const MongoStore = connectMongo.MongoStore || connectMongo.default || connectMongo;   // works with any connect-mongo version
const reader = require('./services/serialReader');
const runtime = require('./services/runtime');
const notifier = require('./services/notifier');
const anomaly = require('./services/anomaly');
const loadManager = require('./services/loadManager');
const requireAuth = require('./middleware/auth');
const { attachAdmin, requireAdminPage, requireRealAdminPage } = require('./middleware/admin');

process.on('unhandledRejection', (e) => console.error('Unhandled error:', e));

const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb+srv://sahilsutar0203_db_user:sahil0203@cluster0.y6uldns.mongodb.net/smart_arduino?retryWrites=true&w=majority';

(async () => {
  try {
    await mongoose.connect(MONGO_URI);
    console.log('MongoDB connected');
    await runtime.refreshDevice();   // which admin owns the physical Arduino
  } catch (e) {
    console.error('MongoDB connection failed:', e.message);
    console.error('Start MongoDB (or put your Atlas link in MONGO_URI in .env) and run again.');
    process.exit(1);
  }

  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  app.use(express.static(path.join(__dirname, 'public')));
  app.use(express.urlencoded({ extended: false }));

  app.use(session({
    secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({ mongoUrl: MONGO_URI, collectionName: 'sessions' }),
    cookie: { httpOnly: true, sameSite: 'lax', maxAge: 7 * 24 * 60 * 60 * 1000 },
  }));
  app.use((req, res, next) => { res.locals.user = req.session.user || null; next(); });
  app.use(attachAdmin);   // req.ws = the workspace (data set) this person may see

  app.use('/', require('./routes/auth'));                          // /login /signup /pending /logout
  app.use('/', require('./routes/access'));                        // admin approves / denies from the e-mail
  app.use('/', require('./routes/unsubscribe'));                    // public "stop emails" link
  app.use('/api/control', requireAuth, require('./routes/control'));   // remote OFF (owner only)
  app.use('/api', requireAuth, require('./routes/api'));           // protected
  app.use('/notifications', requireAuth, requireAdminPage, require('./routes/notify')); // not for stand-ins
  app.use('/events', requireAuth, require('./routes/events'));       // alerts + event log
  app.use('/analytics', requireAuth, require('./routes/analytics')); // energy history + cost
  app.use('/settings', requireAuth, requireAdminPage, require('./routes/settings')); // owner only
  app.use('/users', requireAuth, requireRealAdminPage, require('./routes/users'));   // admins only
  app.use('/', requireAuth, require('./routes/pages'));            // protected

  runtime.start();    // routes Arduino readings to the device owner's workspace
  reader.start();     // real data from the Arduino
  notifier.start();   // email / SMS / WhatsApp reports and alerts
  anomaly.start();    // overvoltage, undervoltage, overcurrent, excessive power...
  loadManager.start(); // priority-based load management
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).send('Something went wrong. Please go back and try again.');
  });

  app.listen(PORT, '0.0.0.0', () => console.log(`Open http://localhost:${PORT}`));
})();
