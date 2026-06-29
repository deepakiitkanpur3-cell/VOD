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
    // payload covers both access tokens { sub, email, role } and refresh tokens { sub, tokenId }.
    payload: { sub: string; email?: string; role?: string; tokenId?: string };
    // user is set by jwtVerify() on the access token — always has email and role.
    user: { sub: string; email: string; role: string };
  }
}
