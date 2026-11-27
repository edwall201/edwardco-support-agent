-- Run once in the Supabase SQL editor (or `psql`). Idempotent.
create extension if not exists vector;

-- ── RAG: policy chunks ───────────────────────────────────────────────
create table if not exists policy_chunks (
  id          text primary key,          -- docId#section-slug
  doc_id      text not null,
  title       text not null,
  section     text not null,
  content     text not null,
  tiers       text[] not null default '{all}',
  word_count  int,
  embedding   vector(1536) not null,
  updated_at  timestamptz not null default now()
);

create index if not exists policy_chunks_embedding_idx
  on policy_chunks using hnsw (embedding vector_cosine_ops);
create index if not exists policy_chunks_tiers_idx on policy_chunks using gin (tiers);

-- Cosine similarity search with tier entitlement filter.
create or replace function match_policy_chunks(
  query_embedding vector(1536),
  match_count int default 8,
  filter_tier text default 'public'
)
returns table (id text, title text, section text, content text, tiers text[], similarity float)
language sql stable as $$
  select c.id, c.title, c.section, c.content, c.tiers,
         1 - (c.embedding <=> query_embedding) as similarity
  from policy_chunks c
  where 'all' = any(c.tiers) or filter_tier = any(c.tiers)
  order by c.embedding <=> query_embedding
  limit match_count;
$$;

-- ── Session memory shared by chat + voice ────────────────────────────
create table if not exists support_sessions (
  id          text primary key,
  messages    jsonb not null default '[]'::jsonb,
  state       jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

-- Server uses the service-role key; lock the tables down for anon clients.
alter table policy_chunks enable row level security;
alter table support_sessions enable row level security;
