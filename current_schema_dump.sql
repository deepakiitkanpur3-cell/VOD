--
-- PostgreSQL database dump
--

\restrict tGMeEa6UGmC23dzUJmc91VKUeGU5I53Xhs5Ox2hFNd3nDlOs9urHiksTy0zAbSZ

-- Dumped from database version 16.14 (Ubuntu 16.14-0ubuntu0.24.04.1)
-- Dumped by pg_dump version 16.14 (Ubuntu 16.14-0ubuntu0.24.04.1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;


--
-- Name: EXTENSION pgcrypto; Type: COMMENT; Schema: -; Owner: 
--

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';


--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: vodadmin
--

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.set_updated_at() OWNER TO vodadmin;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: users; Type: TABLE; Schema: public; Owner: vodadmin
--

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email character varying(254) NOT NULL,
    password_hash text NOT NULL,
    role character varying(20) DEFAULT 'admin'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    username character varying(100),
    org_name character varying(200),
    phone character varying(20),
    logo_url text
);


ALTER TABLE public.users OWNER TO vodadmin;

--
-- Name: video_views; Type: TABLE; Schema: public; Owner: vodadmin
--

CREATE TABLE public.video_views (
    id bigint NOT NULL,
    video_id uuid NOT NULL,
    watch_duration_sec integer DEFAULT 0 NOT NULL,
    viewed_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.video_views OWNER TO vodadmin;

--
-- Name: video_views_id_seq; Type: SEQUENCE; Schema: public; Owner: vodadmin
--

CREATE SEQUENCE public.video_views_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.video_views_id_seq OWNER TO vodadmin;

--
-- Name: video_views_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: vodadmin
--

ALTER SEQUENCE public.video_views_id_seq OWNED BY public.video_views.id;


--
-- Name: videos; Type: TABLE; Schema: public; Owner: vodadmin
--

CREATE TABLE public.videos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title character varying(200) NOT NULL,
    course character varying(20) NOT NULL,
    department character varying(100) NOT NULL,
    description text,
    language character varying(30) DEFAULT 'English'::character varying NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    file_path text,
    file_size_bytes bigint,
    original_filename text,
    uploaded_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT videos_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'transcoding'::character varying, 'ready'::character varying, 'error'::character varying])::text[])))
);


ALTER TABLE public.videos OWNER TO vodadmin;

--
-- Name: video_views id; Type: DEFAULT; Schema: public; Owner: vodadmin
--

ALTER TABLE ONLY public.video_views ALTER COLUMN id SET DEFAULT nextval('public.video_views_id_seq'::regclass);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: vodadmin
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: vodadmin
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: video_views video_views_pkey; Type: CONSTRAINT; Schema: public; Owner: vodadmin
--

ALTER TABLE ONLY public.video_views
    ADD CONSTRAINT video_views_pkey PRIMARY KEY (id);


--
-- Name: videos videos_pkey; Type: CONSTRAINT; Schema: public; Owner: vodadmin
--

ALTER TABLE ONLY public.videos
    ADD CONSTRAINT videos_pkey PRIMARY KEY (id);


--
-- Name: users_username_uniq; Type: INDEX; Schema: public; Owner: vodadmin
--

CREATE UNIQUE INDEX users_username_uniq ON public.users USING btree (username) WHERE (username IS NOT NULL);


--
-- Name: video_views_video_id_idx; Type: INDEX; Schema: public; Owner: vodadmin
--

CREATE INDEX video_views_video_id_idx ON public.video_views USING btree (video_id);


--
-- Name: video_views_viewed_at_idx; Type: INDEX; Schema: public; Owner: vodadmin
--

CREATE INDEX video_views_viewed_at_idx ON public.video_views USING btree (viewed_at);


--
-- Name: videos videos_updated_at; Type: TRIGGER; Schema: public; Owner: vodadmin
--

CREATE TRIGGER videos_updated_at BEFORE UPDATE ON public.videos FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: video_views video_views_video_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: vodadmin
--

ALTER TABLE ONLY public.video_views
    ADD CONSTRAINT video_views_video_id_fkey FOREIGN KEY (video_id) REFERENCES public.videos(id) ON DELETE CASCADE;


--
-- Name: videos videos_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: vodadmin
--

ALTER TABLE ONLY public.videos
    ADD CONSTRAINT videos_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--

\unrestrict tGMeEa6UGmC23dzUJmc91VKUeGU5I53Xhs5Ox2hFNd3nDlOs9urHiksTy0zAbSZ

