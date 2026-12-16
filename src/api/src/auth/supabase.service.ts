import {
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthClient, type User } from '@supabase/auth-js';
import { schoolEmail } from './credentials.js';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const storageKey = 'unievent';
const verifierKey = storageKey + '-code-verifier';

@Injectable()
export class SupabaseService {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  private client(verifier?: string) {
    const url = this.config.get<string>('SUPABASE_URL');
    const key = this.config.get<string>('SUPABASE_PUBLISHABLE_KEY');
    if (!url || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !key)
      throw new ServiceUnavailableException();
    // Request-local storage. Only the PKCE verifier crosses the redirect.
    const values = new Map<string, string>();
    if (verifier) values.set(verifierKey, JSON.stringify(verifier));
    const client = new AuthClient({
      url: url + '/auth/v1',
      headers: { apikey: key },
      flowType: 'pkce',
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey,
      persistSession: true,
      storage: {
        getItem: (k) => values.get(k) ?? null,
        setItem: (k, v) => {
          values.set(k, v);
        },
        removeItem: (k) => {
          values.delete(k);
        },
      },
    });
    return { client, values };
  }

  async start() {
    const { client, values } = this.client();
    const origin = this.config.getOrThrow<string>('WEB_ORIGIN');
    if (process.env.NODE_ENV === 'production' && !origin.startsWith('https://'))
      throw new ServiceUnavailableException();
    const { data, error } = await client.signInWithOAuth({
      provider: 'azure',
      options: {
        scopes: 'email',
        redirectTo: new URL('/api/auth/callback', origin).href,
        skipBrowserRedirect: true,
      },
    });
    const verifier: unknown = JSON.parse(values.get(verifierKey) ?? 'null');
    if (
      error ||
      typeof verifier !== 'string' ||
      !data.url ||
      new URL(data.url).searchParams.get('code_challenge_method') !== 's256'
    )
      throw new ServiceUnavailableException();
    return { url: data.url, verifier };
  }

  async authenticate(
    input:
      { code: string; verifier: string } | { email: string; password: string },
  ) {
    const azure = 'code' in input;
    const { client } = this.client(azure ? input.verifier : undefined);
    const { data, error } = azure
      ? await client.exchangeCodeForSession(input.code)
      : await client.signInWithPassword(input);
    if (error || !data.session) {
      if (error && (!error.status || error.status >= 500))
        throw new ServiceUnavailableException();
      throw new UnauthorizedException();
    }
    try {
      const result = await client.getUser(data.session.access_token);
      const user = result.data.user;
      if (result.error || !user || user.id !== data.session.user.id)
        throw new UnauthorizedException();
      return this.identity(user, azure ? 'azure' : 'email');
    } finally {
      // Discard the upstream refresh grant even if local admission fails.
      await client.signOut({ scope: 'local' });
    }
  }

  private identity(user: User, provider: 'azure' | 'email') {
    const identity = user.identities?.[0];
    const claims = identity?.identity_data;
    const email = user.email?.toLowerCase();
    if (
      !uuid.test(user.id) ||
      !email ||
      !user.email_confirmed_at ||
      user.is_anonymous ||
      user.app_metadata.provider !== provider ||
      user.app_metadata.providers?.length !== 1 ||
      user.app_metadata.providers[0] !== provider ||
      user.identities?.length !== 1 ||
      identity?.provider !== provider ||
      identity.user_id !== user.id ||
      typeof claims?.email !== 'string' ||
      claims.email.toLowerCase() !== email
    )
      throw new UnauthorizedException();
    if (provider === 'azure') {
      const tenant = this.config.get<string>('AZURE_TENANT_ID');
      if (
        !tenant ||
        !uuid.test(tenant) ||
        claims.iss !==
          'https://login.microsoftonline.com/' + tenant + '/v2.0' ||
        claims.email_verified !== true ||
        !claims.sub ||
        !schoolEmail(email)
      )
        throw new UnauthorizedException();
    } else if (schoolEmail(email)) throw new UnauthorizedException();
    return {
      supabaseId: user.id,
      email,
      displayName:
        typeof claims.name === 'string' && claims.name.trim()
          ? Array.from(claims.name.trim()).slice(0, 150).join('')
          : email.split('@')[0],
    };
  }
}
