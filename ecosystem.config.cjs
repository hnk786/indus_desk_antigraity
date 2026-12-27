module.exports = {
  apps: [
    {
      name: 'vectoredge',
      script: 'npx',
      args: 'tsx server.ts',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '2G',
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
      },
    },
  ],
};
