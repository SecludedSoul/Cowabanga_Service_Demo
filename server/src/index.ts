import { createApp } from './app';
import { env } from './lib/env';
import { prisma } from './lib/prisma';

const app = createApp();
const server = app.listen(env.port, '0.0.0.0', () => {
  console.log(`🍕 Cowabunga API listening on 0.0.0.0:${env.port} (${env.isProduction ? 'production' : 'development'})`);
  if (env.liffMock) console.log('   LIFF mock mode is ON (LIFF_MOCK=true)');
  if (!env.lineChannelAccessToken) console.log('   LINE_CHANNEL_ACCESS_TOKEN unset: Flex messages will be logged, not sent');
});

async function shutdown() {
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
