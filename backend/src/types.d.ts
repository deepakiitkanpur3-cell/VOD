import 'fastify';

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (
      request: import('fastify').FastifyRequest,
      reply: import('fastify').FastifyReply
    ) => Promise<void>;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    // Every kind of token we sign, since sign()/verify() are typed against this:
    //   access  { sub, email, role, org_id }
    //   refresh { sub, tokenId }
    //   media   { sub, org_id, purpose: 'media', video_id? }  — see MEDIA_TOKEN_TTL
    payload: {
      sub: string;
      email?: string;
      role?: string;
      org_id?: string;
      tokenId?: string;
      purpose?: 'media';
      video_id?: string;
    };
    // Deliberately narrower than `payload`: the authenticate decorator rejects any
    // token that isn't a full access token, so nothing else can ever reach
    // request.user. Media tokens are verified by hand in streamRoutes and never
    // populate it. Keep this strict — widening it would make every route that
    // reads request.user.sub/email/role silently nullable.
    user: { sub: string; email: string; role: string; org_id: string };
  }
}
