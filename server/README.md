# 后端

从根目录 npm ci；复制 .env.example 为 .env；npm run dev:server。生产先 npm run build:server，再 npm start -w @wellloop/server。当前仅 /health，模块职责见 src/modules 各目录。数据目录预留，尚未初始化 SQLite。
