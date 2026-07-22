import axios, { AxiosInstance, AxiosResponse } from 'axios';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { AppError, ErrorCodes } from '../utils/errors.js';

export type XenaAxiosTransport = Pick<AxiosInstance, 'post'> & Partial<Pick<AxiosInstance, 'get'>>;

export interface XenaHttpClientOptions {
  baseURL?: string;
  timeoutMs?: number;
  transport?: XenaAxiosTransport;
  sendTokenCookie?: boolean;
}

export interface XenaHttpResponse {
  data: unknown;
  status: number;
  contentType: string;
  url: URL;
}

export interface XenaRequestOptions {
  headers?: Record<string, string>;
  token?: string;
  query?: Record<string, string | number>;
}

export class XenaHttpClient {
  private readonly client: XenaAxiosTransport;
  private readonly baseURL: string;
  private readonly defaultHeaders: Record<string, string>;
  private readonly sendTokenCookie: boolean;

  constructor(options: XenaHttpClientOptions = {}) {
    this.baseURL = options.baseURL ?? env.XENA_BASE_URL;
    this.sendTokenCookie = options.sendTokenCookie ?? env.XENA_SEND_TOKEN_COOKIE;
    this.defaultHeaders = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': env.XENA_USER_AGENT
    };
    this.client =
      options.transport ??
      axios.create({
        baseURL: this.baseURL,
        timeout: options.timeoutMs ?? env.XENA_RESPONSE_TIMEOUT_MS,
        maxRedirects: 0,
        validateStatus: () => true
      });
  }

  getFinalUrl(path: string, query?: Record<string, string | number>): URL {
    const base = this.baseURL.replace(/\/+$/, '');
    const cleanPath = path.replace(/^\/+/, '');
    const url = new URL(`${base}/${cleanPath}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      url.searchParams.set(key, String(value));
    }
    if (url.pathname.includes('/api/api/')) {
      throw new AppError(ErrorCodes.INTERNAL, 'Invalid Xena upstream URL configuration.', 500);
    }
    return url;
  }

  async post(path: string, body: unknown, tokenOrOptions?: string | XenaRequestOptions): Promise<unknown> {
    return (await this.postWithMeta(path, body, tokenOrOptions)).data;
  }

  async postWithMeta(path: string, body: unknown, tokenOrOptions?: string | XenaRequestOptions): Promise<XenaHttpResponse> {
    const url = this.getFinalUrl(path);
    const options = this.requestOptions(tokenOrOptions);
    const finalHeaders = {
      ...this.defaultHeaders,
      ...this.authHeaders(options.token),
      ...options.headers
    };
    try {
      const response = (await this.client.post(path.replace(/^\/+/, ''), body, {
        headers: finalHeaders
      })) as AxiosResponse;
      const contentType = this.header(response, 'content-type').toLowerCase();
      this.logOutgoingHeaderMetadata(url, response, finalHeaders);

      logger.info(
        {
          method: 'POST',
          hostname: url.hostname,
          pathname: url.pathname,
          upstreamStatus: response.status,
          responseContentType: contentType || null
        },
        'xena upstream request'
      );

      return {
        data: this.normalize(response),
        status: response.status,
        contentType,
        url
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (axios.isAxiosError(error)) {
        if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT' || error.message.toLowerCase().includes('timeout')) {
          throw new AppError(ErrorCodes.XENA_UPSTREAM_TIMEOUT, 'Xena did not respond in time.', 504);
        }
      }
      throw new AppError(ErrorCodes.XENA_UPSTREAM_UNEXPECTED_RESPONSE, 'Xena returned an unexpected response.', 502);
    }
  }

  async get(path: string, tokenOrOptions?: string | XenaRequestOptions): Promise<unknown> {
    return (await this.getWithMeta(path, tokenOrOptions)).data;
  }

  async getWithMeta(path: string, tokenOrOptions?: string | XenaRequestOptions): Promise<XenaHttpResponse> {
    const options = this.requestOptions(tokenOrOptions);
    const url = this.getFinalUrl(path, options.query);
    const finalHeaders = {
      ...this.defaultHeaders,
      ...this.authHeaders(options.token),
      ...options.headers
    };
    try {
      if (!this.client.get) throw new AppError(ErrorCodes.INTERNAL, 'Xena HTTP transport does not support GET.', 500);
      const response = (await this.client.get(path.replace(/^\/+/, ''), {
        headers: finalHeaders,
        params: options.query
      })) as AxiosResponse;
      const contentType = this.header(response, 'content-type').toLowerCase();
      this.logOutgoingHeaderMetadata(url, response, finalHeaders);

      logger.info(
        {
          method: 'GET',
          hostname: url.hostname,
          pathname: url.pathname,
          upstreamStatus: response.status,
          responseContentType: contentType || null
        },
        'xena upstream request'
      );

      return {
        data: this.normalize(response),
        status: response.status,
        contentType,
        url
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (axios.isAxiosError(error)) {
        if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT' || error.message.toLowerCase().includes('timeout')) {
          throw new AppError(ErrorCodes.XENA_UPSTREAM_TIMEOUT, 'Xena did not respond in time.', 504);
        }
      }
      throw new AppError(ErrorCodes.XENA_UPSTREAM_UNEXPECTED_RESPONSE, 'Xena returned an unexpected response.', 502);
    }
  }

  private authHeaders(token?: string): Record<string, string> {
    if (!token) return {};
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (this.sendTokenCookie) headers.Cookie = `Admin-Token=${token}`;
    return headers;
  }

  private requestOptions(tokenOrOptions?: string | XenaRequestOptions): XenaRequestOptions {
    if (typeof tokenOrOptions === 'string') return { token: tokenOrOptions };
    return tokenOrOptions ?? {};
  }

  private logOutgoingHeaderMetadata(url: URL, response: AxiosResponse, fallbackHeaders: Record<string, string>): void {
    const requestHeaders = this.requestHeaders(response) ?? fallbackHeaders;
    const headers = this.lowercaseHeaders(requestHeaders);
    logger.info(
      {
        pathname: url.pathname,
        hasAccept: Boolean(headers.accept),
        hasContentType: Boolean(headers['content-type']),
        hasIstoken: Boolean(headers.istoken),
        istokenValue: headers.istoken === 'false' ? 'false' : undefined,
        hasOrigin: Boolean(headers.origin),
        hasReferer: Boolean(headers.referer),
        hasAcceptLanguage: Boolean(headers['accept-language']),
        hasUserAgent: Boolean(headers['user-agent']),
        hasAuthorization: Boolean(headers.authorization),
        hasCookie: Boolean(headers.cookie),
        hasTimezoneOffset: url.searchParams.has('timezoneOffset')
      },
      'xena outgoing header metadata'
    );
  }

  private requestHeaders(response: AxiosResponse): Record<string, unknown> | undefined {
    const request = response.request as { getHeaders?: () => Record<string, unknown> } | undefined;
    return typeof request?.getHeaders === 'function' ? request.getHeaders() : undefined;
  }

  private lowercaseHeaders(headers: Record<string, unknown>): Record<string, string> {
    return Object.fromEntries(
      Object.entries(headers).map(([key, value]) => {
        const headerValue = Array.isArray(value) ? value.join(', ') : String(value);
        return [key.toLowerCase(), headerValue];
      })
    );
  }

  private normalize(response: AxiosResponse): unknown {
    const contentType = this.header(response, 'content-type').toLowerCase();

    if (response.status >= 300 && response.status < 400) {
      throw new AppError(ErrorCodes.XENA_UPSTREAM_UNEXPECTED_RESPONSE, 'Xena returned an unexpected response.', 502);
    }
    if (contentType.includes('text/html')) {
      throw new AppError(ErrorCodes.XENA_UPSTREAM_UNEXPECTED_RESPONSE, 'Xena returned an unexpected response.', 502);
    }
    if (response.data == null || response.data === '') {
      throw new AppError(ErrorCodes.XENA_UPSTREAM_UNEXPECTED_RESPONSE, 'Xena returned an unexpected response.', 502);
    }
    if (typeof response.data === 'string') {
      const trimmed = response.data.trim();
      if (!trimmed || trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html') || trimmed.startsWith('<')) {
        throw new AppError(ErrorCodes.XENA_UPSTREAM_UNEXPECTED_RESPONSE, 'Xena returned an unexpected response.', 502);
      }
      throw new AppError(ErrorCodes.XENA_UPSTREAM_UNEXPECTED_RESPONSE, 'Xena returned an unexpected response.', 502);
    }

    return response.data;
  }

  private header(response: AxiosResponse, name: string): string {
    const headers = response.headers as Record<string, unknown>;
    const value = headers[name] ?? headers[name.toLowerCase()] ?? headers[name.toUpperCase()];
    return typeof value === 'string' ? value : '';
  }
}
