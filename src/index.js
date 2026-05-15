
const express = require('express');
const cookieParser = require('cookie-parser');
const path = require('path');

require('./database');

const adminRouter = require('./routes/admin');
const redirectRouter = require('./routes/redirect');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

app.use('/admin', adminRouter);
app.use('/r', redirectRouter);
app.get('/', (req, res) => res.redirect('/admin'));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`ZapLink Rotator rodando na porta ${PORT}`);
});
