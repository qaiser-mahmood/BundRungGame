import {defineConfig} from 'vitest/config';

export default defineConfig({
 test:{include:['__tests__/**/*.test.ts'],maxWorkers:2,testTimeout:30000,hookTimeout:60000},
});
