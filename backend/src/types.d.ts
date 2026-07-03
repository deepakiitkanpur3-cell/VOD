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
    // payload covers both access tokens { sub, email, role, org_id } and refresh tokens { sub, tokenId }.
    payload: { sub: string; email?: string; role?: string; org_id?: string; tokenId?: string };
    // user is set by jwtVerify() on the access token — always has email, role, and org_id.
    user: { sub: string; email: string; role: string; org_id: string };
  }
}
