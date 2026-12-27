const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { createMethods, createModels } = require('@librechat/data-schemas');

let mongo;
let methods;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  Object.assign(mongoose.models, createModels(mongoose));
  methods = createMethods(mongoose);
  await mongoose.connect(mongo.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

describe('OBARITO conversation persistence fixture', () => {
  it('reopens five ordered turns with deduplicated identities and account isolation', async () => {
    const guestConversation = '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b';
    const accountConversation = '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7c';
    const guest = 'guest-user';
    const account = 'account-user';
    const persist = async ({ owner, conversationId, prefix, tenantId, title }) => {
      await methods.saveConvo(
        { userId: owner },
        { conversationId, title, endpoint: 'openAI', tenantId },
      );
      for (let index = 1; index <= 5; index += 1) {
        const userId = `${prefix}-user-${index}`;
        const assistantId = `${prefix}-assistant-${index}`;
        const user = {
          conversationId,
          messageId: userId,
          parentMessageId:
            index === 1
              ? '00000000-0000-0000-0000-000000000000'
              : `${prefix}-assistant-${index - 1}`,
          isCreatedByUser: true,
          text: `${prefix} question ${index}`,
          files: index === 5 ? [{ file_id: `${prefix}-file-${index}`, type: 'image/png' }] : [],
        };
        expect(await methods.saveMessage({ userId: owner }, user)).toMatchObject({
          messageId: userId,
        });
        await methods.saveMessage({ userId: owner }, user);
        await methods.saveMessage(
          { userId: owner },
          {
            conversationId,
            messageId: assistantId,
            parentMessageId: userId,
            isCreatedByUser: false,
            text: `${prefix} answer ${index}`,
          },
        );
      }
    };
    await persist({
      owner: guest,
      conversationId: guestConversation,
      prefix: 'guest',
      tenantId: 'tenant-guest',
      title: 'Five-turn guest history',
    });
    await persist({
      owner: account,
      conversationId: accountConversation,
      prefix: 'account',
      tenantId: 'tenant-account',
      title: 'Five-turn account history',
    });

    const reopened = async (owner, conversationId) =>
      methods.getMessages(
        { user: owner, conversationId },
        'messageId parentMessageId text files isCreatedByUser',
        { sort: { createdAt: 1 } },
      );
    const guestMessages = await reopened(guest, guestConversation);
    const accountMessages = await reopened(account, accountConversation);
    for (const [messages, prefix] of [
      [guestMessages, 'guest'],
      [accountMessages, 'account'],
    ]) {
      expect(messages).toHaveLength(10);
      expect(messages.map((message) => message.messageId)).toEqual([
        `${prefix}-user-1`,
        `${prefix}-assistant-1`,
        `${prefix}-user-2`,
        `${prefix}-assistant-2`,
        `${prefix}-user-3`,
        `${prefix}-assistant-3`,
        `${prefix}-user-4`,
        `${prefix}-assistant-4`,
        `${prefix}-user-5`,
        `${prefix}-assistant-5`,
      ]);
      for (let index = 1; index <= 5; index += 1) {
        const pair = messages.slice((index - 1) * 2, index * 2);
        expect(pair).toHaveLength(2);
        expect(pair[0]).toMatchObject({
          messageId: `${prefix}-user-${index}`,
          parentMessageId:
            index === 1
              ? '00000000-0000-0000-0000-000000000000'
              : `${prefix}-assistant-${index - 1}`,
          isCreatedByUser: true,
        });
        expect(pair[1]).toMatchObject({
          messageId: `${prefix}-assistant-${index}`,
          parentMessageId: `${prefix}-user-${index}`,
          isCreatedByUser: false,
        });
      }
      expect(messages.at(-2).files).toEqual([
        expect.objectContaining({ file_id: `${prefix}-file-5`, type: 'image/png' }),
      ]);
    }

    expect(await methods.getConvo(account, guestConversation)).toBeNull();
    expect(await methods.getMessages({ user: account, conversationId: guestConversation })).toEqual(
      [],
    );
    expect(await methods.getConvo(guest, accountConversation)).toBeNull();
    expect(await methods.getMessages({ user: guest, conversationId: accountConversation })).toEqual(
      [],
    );
  });
});
