/**
 * 티끌모아 앱 설정
 *
 * 아래 두 값만 채우면 클라우드 저장이 자동으로 켜집니다.
 * Supabase 대시보드 → Settings → API 에서 복사하세요.
 *
 *   SUPABASE_URL      : https://xxxxxxxx.supabase.co
 *   SUPABASE_ANON_KEY : eyJ... 로 시작하는 anon public key
 *
 * 비워두면 앱은 이 기기 안에만 데이터를 저장하며, 그 외 모든 기능은 동일하게 동작합니다.
 *
 * anon key 는 브라우저에 공개되도록 설계된 키입니다.
 * 실제 데이터 보호는 Supabase 의 RLS(행 수준 보안) 정책이 담당하므로,
 * 이 파일이 공개 저장소에 올라가도 다른 사람이 내 기록을 볼 수 없습니다.
 */
window.TIKKEUL_CONFIG = {
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
};
