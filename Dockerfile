FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY .env.example README.md ./
ENV PORT=7000
EXPOSE 7000
CMD ["npm", "start"]
