FROM mcr.microsoft.com/playwright:v1.49.1-noble
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev && npm install playwright@1.49.1
COPY scan.js server.js ./
COPY public ./public
COPY templates ./templates
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
