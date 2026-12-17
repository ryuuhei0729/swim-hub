-- HOME-20: カレンダーのセルの引き継ぎ (リレー) 記録の「R」
--
-- calendar_view の record 項目の metadata に has_relaying_record (boolean) を足す。
-- record 項目は大会単位 (id = competition.id) で、metadata に records の行は無い。
-- そのためクライアントの metadata.record.is_relaying は常に undefined で「R」が出なかった。
-- 本人の records にその大会の is_relaying = true の行があれば true。
--
-- 追加のみ: 列・既存の metadata のキーは変えない (CREATE OR REPLACE VIEW で列は同一)。
-- 旧アプリ・旧 web は新しいキーを読まないだけで、これまでどおり動く。DB → web → mobile の順で出せる。
-- security_invoker は維持する (CREATE OR REPLACE は reloptions を消さないが、念のため明示)。

CREATE OR REPLACE VIEW public.calendar_view WITH (security_invoker = true) AS
SELECT p.id,
    'practice'::text AS item_type,
    p.date AS item_date,
    COALESCE(p.title, '練習'::text) AS title,
    p.place,
    p.note,
    jsonb_build_object('practice', to_jsonb(p.*), 'user_id', p.user_id) AS metadata
   FROM practices p
  WHERE p.user_id = (( SELECT auth.uid() AS uid)) AND p.team_id IS NULL AND NOT (EXISTS ( SELECT 1
           FROM practice_logs pl
          WHERE pl.practice_id = p.id))
UNION ALL
 SELECT p.id,
    'team_practice'::text AS item_type,
    p.date AS item_date,
    COALESCE(p.title, 'チーム練習'::text) AS title,
    p.place,
    p.note,
    jsonb_build_object('practice', to_jsonb(p.*), 'user_id', p.user_id, 'team_id', p.team_id, 'team', to_jsonb(t.*)) AS metadata
   FROM practices p
     JOIN teams t ON t.id = p.team_id
  WHERE p.team_id IS NOT NULL AND NOT (EXISTS ( SELECT 1
           FROM practice_logs pl
          WHERE pl.practice_id = p.id AND pl.user_id = (( SELECT auth.uid() AS uid)))) AND (EXISTS ( SELECT 1
           FROM team_memberships tm
          WHERE tm.team_id = p.team_id AND tm.user_id = (( SELECT auth.uid() AS uid)) AND tm.is_active = true))
UNION ALL
 SELECT pl.id,
    'practice_log'::text AS item_type,
    p.date AS item_date,
        CASE
            WHEN pl.set_count = 1 THEN ((pl.distance::text || 'm × '::text) || pl.rep_count::text) || '本'::text
            ELSE ((((pl.distance::text || 'm × '::text) || pl.rep_count::text) || '本 × '::text) || pl.set_count::text) || 'セット'::text
        END AS title,
    p.place,
    pl.note,
    jsonb_build_object('practice_log', to_jsonb(pl.*), 'practice', to_jsonb(p.*), 'user_id', pl.user_id) AS metadata
   FROM practice_logs pl
     JOIN practices p ON p.id = pl.practice_id
  WHERE pl.user_id = (( SELECT auth.uid() AS uid)) AND p.team_id IS NULL
UNION ALL
 SELECT pl.id,
    'practice_log'::text AS item_type,
    p.date AS item_date,
        CASE
            WHEN pl.set_count = 1 THEN ((pl.distance::text || 'm × '::text) || pl.rep_count::text) || '本'::text
            ELSE ((((pl.distance::text || 'm × '::text) || pl.rep_count::text) || '本 × '::text) || pl.set_count::text) || 'セット'::text
        END AS title,
    p.place,
    pl.note,
    jsonb_build_object('practice_log', to_jsonb(pl.*), 'practice', to_jsonb(p.*), 'user_id', pl.user_id, 'team_id', p.team_id, 'team', to_jsonb(t.*)) AS metadata
   FROM practice_logs pl
     JOIN practices p ON p.id = pl.practice_id
     JOIN teams t ON t.id = p.team_id
  WHERE p.team_id IS NOT NULL AND pl.user_id = (( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
           FROM team_memberships tm
          WHERE tm.team_id = p.team_id AND tm.user_id = (( SELECT auth.uid() AS uid)) AND tm.is_active = true))
UNION ALL
 SELECT c.id,
    'competition'::text AS item_type,
    d.date::date AS item_date,
    COALESCE(c.title, '大会'::text) AS title,
    c.place,
    c.note,
    jsonb_build_object('competition', to_jsonb(c.*), 'user_id', c.user_id, 'pool_type', c.pool_type, 'is_multi_day', c.end_date IS NOT NULL) AS metadata
   FROM competitions c
     CROSS JOIN LATERAL generate_series(c.date::timestamp with time zone, COALESCE(c.end_date, c.date)::timestamp with time zone, '1 day'::interval) d(date)
  WHERE c.user_id = (( SELECT auth.uid() AS uid)) AND c.team_id IS NULL AND NOT (EXISTS ( SELECT 1
           FROM records r
          WHERE r.competition_id = c.id AND r.user_id = (( SELECT auth.uid() AS uid)))) AND NOT (EXISTS ( SELECT 1
           FROM entries e
          WHERE e.competition_id = c.id AND e.user_id = (( SELECT auth.uid() AS uid)) AND e.team_id IS NULL))
UNION ALL
 SELECT c.id,
    'team_competition'::text AS item_type,
    d.date::date AS item_date,
    COALESCE(c.title, '大会'::text) AS title,
    c.place,
    c.note,
    jsonb_build_object('competition', to_jsonb(c.*), 'user_id', c.user_id, 'team_id', c.team_id, 'team', to_jsonb(t.*), 'pool_type', c.pool_type, 'is_multi_day', c.end_date IS NOT NULL) AS metadata
   FROM competitions c
     JOIN teams t ON t.id = c.team_id
     CROSS JOIN LATERAL generate_series(c.date::timestamp with time zone, COALESCE(c.end_date, c.date)::timestamp with time zone, '1 day'::interval) d(date)
  WHERE c.team_id IS NOT NULL AND (EXISTS ( SELECT 1
           FROM team_memberships tm
          WHERE tm.team_id = c.team_id AND tm.user_id = (( SELECT auth.uid() AS uid)) AND tm.is_active = true)) AND NOT (EXISTS ( SELECT 1
           FROM records r
          WHERE r.competition_id = c.id AND r.user_id = (( SELECT auth.uid() AS uid)))) AND NOT (EXISTS ( SELECT 1
           FROM entries e
          WHERE e.competition_id = c.id AND e.user_id = (( SELECT auth.uid() AS uid))))
UNION ALL
 SELECT c.id,
    'entry'::text AS item_type,
    d.date::date AS item_date,
    COALESCE(c.title, '大会'::text) AS title,
    c.place,
    NULL::text AS note,
    jsonb_build_object('competition', to_jsonb(c.*), 'user_id', c.user_id, 'is_multi_day', c.end_date IS NOT NULL) AS metadata
   FROM competitions c
     CROSS JOIN LATERAL generate_series(c.date::timestamp with time zone, COALESCE(c.end_date, c.date)::timestamp with time zone, '1 day'::interval) d(date)
  WHERE c.user_id = (( SELECT auth.uid() AS uid)) AND c.team_id IS NULL AND NOT (EXISTS ( SELECT 1
           FROM records r
          WHERE r.competition_id = c.id AND r.user_id = (( SELECT auth.uid() AS uid)))) AND (EXISTS ( SELECT 1
           FROM entries e
          WHERE e.competition_id = c.id AND e.user_id = (( SELECT auth.uid() AS uid)) AND e.team_id IS NULL))
UNION ALL
 SELECT c.id,
    'entry'::text AS item_type,
    d.date::date AS item_date,
    COALESCE(c.title, '大会'::text) AS title,
    c.place,
    NULL::text AS note,
    jsonb_build_object('competition', to_jsonb(c.*), 'user_id', c.user_id, 'team_id', c.team_id, 'team', to_jsonb(t.*), 'is_multi_day', c.end_date IS NOT NULL) AS metadata
   FROM competitions c
     JOIN teams t ON t.id = c.team_id
     CROSS JOIN LATERAL generate_series(c.date::timestamp with time zone, COALESCE(c.end_date, c.date)::timestamp with time zone, '1 day'::interval) d(date)
  WHERE c.team_id IS NOT NULL AND (EXISTS ( SELECT 1
           FROM team_memberships tm
          WHERE tm.team_id = c.team_id AND tm.user_id = (( SELECT auth.uid() AS uid)) AND tm.is_active = true)) AND NOT (EXISTS ( SELECT 1
           FROM records r
          WHERE r.competition_id = c.id AND r.user_id = (( SELECT auth.uid() AS uid)))) AND (EXISTS ( SELECT 1
           FROM entries e
          WHERE e.competition_id = c.id AND e.user_id = (( SELECT auth.uid() AS uid))))
UNION ALL
 SELECT c.id,
    'record'::text AS item_type,
    d.date::date AS item_date,
    COALESCE(c.title, '大会'::text) AS title,
    c.place,
    NULL::text AS note,
    jsonb_build_object('competition', to_jsonb(c.*), 'user_id', c.user_id, 'pool_type', c.pool_type, 'is_multi_day', c.end_date IS NOT NULL, 'has_relaying_record', (EXISTS ( SELECT 1 FROM records rr WHERE rr.competition_id = c.id AND rr.user_id = (( SELECT auth.uid() AS uid)) AND rr.is_relaying))) AS metadata
   FROM competitions c
     CROSS JOIN LATERAL generate_series(c.date::timestamp with time zone, COALESCE(c.end_date, c.date)::timestamp with time zone, '1 day'::interval) d(date)
  WHERE c.user_id = (( SELECT auth.uid() AS uid)) AND c.team_id IS NULL AND (EXISTS ( SELECT 1
           FROM records r
          WHERE r.competition_id = c.id AND r.user_id = (( SELECT auth.uid() AS uid))))
UNION ALL
 SELECT c.id,
    'record'::text AS item_type,
    d.date::date AS item_date,
    COALESCE(c.title, '大会'::text) AS title,
    c.place,
    NULL::text AS note,
    jsonb_build_object('competition', to_jsonb(c.*), 'user_id', c.user_id, 'team_id', c.team_id, 'team', to_jsonb(t.*), 'pool_type', c.pool_type, 'is_multi_day', c.end_date IS NOT NULL, 'has_relaying_record', (EXISTS ( SELECT 1 FROM records rr WHERE rr.competition_id = c.id AND rr.user_id = (( SELECT auth.uid() AS uid)) AND rr.is_relaying))) AS metadata
   FROM competitions c
     JOIN teams t ON t.id = c.team_id
     CROSS JOIN LATERAL generate_series(c.date::timestamp with time zone, COALESCE(c.end_date, c.date)::timestamp with time zone, '1 day'::interval) d(date)
  WHERE c.team_id IS NOT NULL AND (EXISTS ( SELECT 1
           FROM team_memberships tm
          WHERE tm.team_id = c.team_id AND tm.user_id = (( SELECT auth.uid() AS uid)) AND tm.is_active = true)) AND (EXISTS ( SELECT 1
           FROM records r
          WHERE r.competition_id = c.id AND r.user_id = (( SELECT auth.uid() AS uid))));

GRANT SELECT ON TABLE public.calendar_view TO authenticated, service_role;
