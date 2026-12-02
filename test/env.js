// imported FIRST by every test file: the app reads these variables when it loads
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_secret_test_secret_test_secret';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.API_URL = 'http://localhost:5000';
process.env.PAYMENT_MODE = 'simulated';
process.env.REQUIRE_EMAIL_VERIFICATION = 'false';
delete process.env.ORGANIZER_BLOG_AUTO_PUBLISH;
