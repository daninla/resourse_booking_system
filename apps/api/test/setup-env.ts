// Runs before any test module is imported: ConfigModule.forRoot validates the env at import time.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://booking:booking@localhost:5433/booking_test';
process.env.JWT_SECRET ??= 'e2e-test-secret-that-is-long-enough-0123456789';
