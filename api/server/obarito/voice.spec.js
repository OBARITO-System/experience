jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, res, next) =>
    req.user ? next() : res.status(401).json({ code: 'PLATFORM_SESSION_REQUIRED' }),
}));
jest.mock('@librechat/api', () => ({
  GenerationJobManager: {},
  createVoiceService: jest.fn(),
  mintVoiceToken: jest.fn(),
}));
jest.mock('~/models', () => ({}));

const express = require('express');
const request = require('supertest');
const { createVoiceRouter } = require('./voice');

describe('OBARITO voice routes', () => {
  it('denies unauthenticated lifecycle create', async () => {
    const service = { create: jest.fn() };
    const app = express();
    app.use(express.json());
    app.use(
      createVoiceRouter({
        config: {
          voice: {
            workerSecret: 'w'.repeat(32),
          },
        },
        service,
      }),
    );

    const response = await request(app).post('/v1/voice/sessions').send({
      conversationId: 'conversation-1',
      generationCreatedAt: 1,
    });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ code: 'PLATFORM_SESSION_REQUIRED' });
    expect(service.create).not.toHaveBeenCalled();
  });
});
