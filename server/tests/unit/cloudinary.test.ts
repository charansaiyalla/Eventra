import { createHash } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { MediaService, mediaFolder } from '../../src/infrastructure/media/cloudinary.js';
import { AppError } from '../../src/utils/app-error.js';

const config = { cloudinary: { cloudName: 'demo', apiKey: 'key123', apiSecret: 'secret-xyz' } };

afterEach(() => vi.unstubAllGlobals());

describe('Cloudinary media service', () => {
  it('is disabled without credentials and never leaks the secret in signatures', () => {
    expect(new MediaService({}).enabled).toBe(false);
    expect(() => new MediaService({}).createUploadSignature('eventra/events/x')).toThrow(AppError);

    const signature = new MediaService(config).createUploadSignature(mediaFolder('events', 'e1'));
    expect(signature.folder).toBe('eventra/events/e1');
    expect(JSON.stringify(signature)).not.toContain('secret-xyz');
    const payload = `allowed_formats=${signature.allowedFormats}&folder=${signature.folder}&public_id=${signature.publicId}&timestamp=${signature.timestamp}`;
    expect(signature.signature).toBe(
      createHash('sha1')
        .update(payload + 'secret-xyz')
        .digest('hex'),
    );
  });

  it('inspects assets through the Admin API with basic auth', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          public_id: 'eventra/events/e1/abc',
          version: 5,
          format: 'png',
          bytes: 10,
          width: 2,
          height: 3,
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const details = await new MediaService(config).inspectImage('eventra/events/e1/abc');
    expect(details).toEqual({
      publicId: 'eventra/events/e1/abc',
      version: 5,
      format: 'png',
      bytes: 10,
      width: 2,
      height: 3,
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://api.cloudinary.com/v1_1/demo/resources/image/upload/eventra/events/e1/abc',
    );
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('key123:secret-xyz').toString('base64')}`,
    );

    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 404 }));
    expect(await new MediaService(config).inspectImage('missing')).toBeNull();
  });

  it('signs destroy requests and treats "not found" as success', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 'ok' })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 'not found' })));
    vi.stubGlobal('fetch', fetchMock);
    const service = new MediaService(config);
    expect(await service.destroyImage('eventra/events/e1/abc')).toBe('deleted');
    expect(await service.destroyImage('eventra/events/e1/abc')).toBe('not_found');

    const body = new URLSearchParams(
      (fetchMock.mock.calls[0] as [string, RequestInit])[1].body as URLSearchParams,
    );
    const expected = createHash('sha1')
      .update(
        `invalidate=true&public_id=eventra/events/e1/abc&timestamp=${body.get('timestamp')}secret-xyz`,
      )
      .digest('hex');
    expect(body.get('signature')).toBe(expected);
    expect(body.get('api_key')).toBe('key123');
    expect(body.has('api_secret')).toBe(false);
  });

  it('turns provider failures and timeouts into a 502 without details', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ETIMEDOUT')));
    await expect(new MediaService(config).destroyImage('x')).rejects.toMatchObject({
      statusCode: 502,
      code: 'MEDIA_PROVIDER_ERROR',
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('oops', { status: 500 })));
    await expect(new MediaService(config).inspectImage('x')).rejects.toMatchObject({
      code: 'MEDIA_PROVIDER_ERROR',
    });
  });
});
