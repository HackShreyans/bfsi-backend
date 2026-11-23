require('dotenv').config({ path: process.env.NODE_ENV === 'production' ? '.env.prod' : '.env.dev' })
const os = require('os')

const cpuCount = Math.max(1, (os.cpus() || []).length - 1)

module.exports = {
  apps: [
    // Production: run built JS in cluster mode across (cpus-1) instances
    {
      name: 'market-finance-backend',
      script: 'dist/main.js',
      instances: cpuCount,
      exec_mode: 'cluster',
      watch: false,
      // Graceful and restart options
      listen_timeout: 8000,
      kill_timeout: 20000,
      max_restarts: 5,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        PORT: process.env.PORT || 4000,
        DATABASE_URL: process.env.DATABASE_URL
      }
    },
    // Development: single instance with file watch to avoid port conflicts
    {
      name: 'market-finance-backend-dev',
      script: 'npm',
      args: 'run start:dev',
      instances: 1,
      exec_mode: 'fork',
      watch: ['src', 'prisma'],
      max_restarts: 3,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'development',
        PORT: process.env.PORT || 4000,
        DATABASE_URL: process.env.DATABASE_URL
      }
    }
  ]
}

