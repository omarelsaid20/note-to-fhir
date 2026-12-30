import { inject } from 'vitest';

// Code that opens its own connection must use the test database too.
process.env.DATABASE_URL = inject('databaseUrl');
