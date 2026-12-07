PLACEHOLDER AUDIO
=================
Letakkan file audio (MP3) di folder ini dengan nama persis:

  menu_bgm.mp3 -> musik latar (loop) di Main Menu, Material, & Select Mode
  bgm.mp3      -> musik latar (loop) saat GAMEPLAY
  type.mp3     -> SFX ketikan keyboard (sangat pendek, < 0.1 detik)
  enter.mp3    -> SFX tombol Enter
  error.mp3    -> SFX ALERT (perintah salah)
  success.mp3  -> SFX misi selesai

Jika sebuah file belum ada, game otomatis memakai suara sintetis (Web Audio API)
sehingga SFX & BGM tetap berfungsi saat pengujian.
Suara boot / ignition selalu memakai synthesizer bawaan.
