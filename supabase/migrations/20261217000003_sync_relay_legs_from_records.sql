-- =============================================================================
-- OPS-39: 代理入力したリレーの区間を、本人が記録の編集で直したらチームのリレー表示にも反映する (2026-12-17)
--
-- 管理者が代理入力したリレーは relay_record_legs (leg_time) に区間タイムを持ち、record_id で本人の records
-- (time) を指す。本人が記録の編集で records.time を直しても leg_time は変わらず、チームのリレー表示が古いままだった。
--
-- 方針:
--   * records.time が変わったら、その records を指す relay_record_legs の leg_time を新しい time にそろえる。
--   * 合計 (relay_records.total_time) は区間の総和で置き換えない。リポは合計を「保存値を正」とし (公式記録が総和と
--     1/100 秒ずれることがある)、総和との一致は正常な状態であって強制ではない。そこで合計には
--     「その脚の leg_time が変わった差分 (新しい time - 更新前の leg_time)」だけを足す。
--     更新前の leg_time を基準にするのは、既存データに脚と records の食い違いがあっても、
--     脚が動いた量と合計が動く量が必ず一致するため (OLD.time 基準だと食い違いの分だけ合計が増減し過ぎる)。
--   * time が変わらない更新 (反応時間だけの変更など) は、脚の reaction_time だけ写し、leg_time と合計には触らない。
--   * 1 つの records を複数のリレーが指す場合は、脚ごとに、それぞれのリレーへ差分を足す。
--   * time <= 0 は leg_time の CHECK (> 0) に反するので写さない。差分を足した合計が 0 以下になる場合も合計は動かさない。
--   * 本人が records を削除したときは、既存の FK (relay_record_legs.record_id ON DELETE SET NULL) のまま、
--     区間・合計は残る。この migration は削除については何もしない。
--
-- 本人は relay_record_legs・relay_records を更新する RLS を持たないため、関数は SECURITY DEFINER にする (RLS は変えない)。
-- 関数が触るのは、更新された records 自身を指す脚と、その脚のリレーの合計だけ。
-- 追加のみ (関数とトリガの追加)・冪等 (CREATE OR REPLACE / DROP TRIGGER IF EXISTS)。既存の行は書き換えない。
-- =============================================================================
CREATE OR REPLACE FUNCTION public.sync_relay_legs_from_record()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_leg record;
  v_time_changed boolean := OLD."time" IS DISTINCT FROM NEW."time";
BEGIN
  FOR v_leg IN
    SELECT id, relay_record_id, leg_time
      FROM public.relay_record_legs
     WHERE record_id = NEW.id
       FOR UPDATE
  LOOP
    IF v_time_changed AND NEW."time" IS NOT NULL AND NEW."time" > 0 THEN
      UPDATE public.relay_record_legs
         SET leg_time = NEW."time",
             reaction_time = NEW.reaction_time
       WHERE id = v_leg.id;

      IF v_leg.leg_time IS DISTINCT FROM NEW."time" THEN
        UPDATE public.relay_records
           SET total_time = total_time + (NEW."time" - v_leg.leg_time)
         WHERE id = v_leg.relay_record_id
           AND total_time + (NEW."time" - v_leg.leg_time) > 0;
      END IF;
    ELSE
      -- time が変わらない (または写せない) 更新: 反応時間だけ写し、leg_time と合計は動かさない
      UPDATE public.relay_record_legs
         SET reaction_time = NEW.reaction_time
       WHERE id = v_leg.id
         AND reaction_time IS DISTINCT FROM NEW.reaction_time;
    END IF;
  END LOOP;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_relay_legs_from_record() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_relay_legs_from_record ON public.records;
CREATE TRIGGER sync_relay_legs_from_record
  AFTER UPDATE OF "time", reaction_time ON public.records
  FOR EACH ROW
  WHEN (OLD."time" IS DISTINCT FROM NEW."time"
        OR OLD.reaction_time IS DISTINCT FROM NEW.reaction_time)
  EXECUTE FUNCTION public.sync_relay_legs_from_record();
