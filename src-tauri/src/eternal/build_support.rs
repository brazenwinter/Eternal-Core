// Included by build.rs in place of `tauri_build::build()`: the same build, plus the permissions of
// Core's "eternal" plugin (src/eternal/mod.rs). Keep this command list in step with generate_handler! in mod.rs.
tauri_build::try_build(
    tauri_build::Attributes::new()
        // Core 2.2.0: test executables never get Tauri's resource manifest (it's linked into the app's own exe only), so
        // they stop at once on Windows with STATUS_ENTRYPOINT_NOT_FOUND (comctl32 v6 imports). For the CI test build
        // only (CORE_TEST_MANIFEST set), the same manifest is embedded by the linker in every target instead.
        .windows_attributes({
            // Core 2.5.0: Core's own ears (eternal/voice_model.rs). The listening engine's DLL is delay-loaded, so Core
            // and its test executables start without it; Core loads it by full path from its install folder on first use.
            if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
                println!("cargo:rustc-link-arg=/DELAYLOAD:sherpa-onnx-c-api.dll");
                // 2.5.0 (whole-build review): sherpa-onnx-sys also links onnxruntime; if an import of it ever stays it must
                // be delay-loaded too, since it lives in voice\ beside sherpa (a warning LNK4199 if nothing imports it).
                println!("cargo:rustc-link-arg=/DELAYLOAD:onnxruntime.dll");
                println!("cargo:rustc-link-arg=delayimp.lib");
            }
            println!("cargo:rerun-if-env-changed=CORE_TEST_MANIFEST");
            println!("cargo:rerun-if-env-changed=CORE_SIMKL_CLIENT_ID"); // Core 3.4.0: Core's public Simkl client_id (simkl.rs)
            if std::env::var_os("CORE_TEST_MANIFEST").is_some() {
                let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/eternal/test-common-controls.manifest");
                println!("cargo:rerun-if-changed={}", manifest.display());
                println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
                println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
                tauri_build::WindowsAttributes::new_without_app_manifest()
            } else {
                // Core 3.5.0 (Aster 1.3.0): Tauri's manifest plus Windows 10 and 11 (aster.exe.manifest); without it Windows
                // tells every library in the process that it runs on Windows 8, and Lossless Scaling captures nothing.
                tauri_build::WindowsAttributes::new().app_manifest(include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/aster.exe.manifest")))
            }
        })
        .plugin(
        "eternal",
        tauri_build::InlinedPlugin::new()
            .commands(&[
                "hltb_lookup", "steam_controller_state", "steam_controller_start_steam",
                "steam_wishlist", "steam_store_open", "itad_prices", "secret_set", "secret_status",
                "romm_platforms", "romm_download", "romm_progress", "romm_folder",
                "direct_download_add", "direct_download_jobs", "direct_download_action",
                "performance_video_memory", "mixer_apps", "mixer_set", "tool_open", "tools_installed",
                "club_feed", "club_site",
                "wiimote_enable", "wiimote_status", "steam_tools_state", "steam_remote_control_set", "steam_restart", "steam_blacklist_set",
                "lossless_state", "lossless_toggle", "lossless_forget", "amd_driver_info", "amd_software_open",
                "romm_games", "romm_install", "romm_installs", "romm_cancel", "romm_clear_finished",
                "livetv_load", "livetv_programmes", "livetv_find",
                "animation_hold",
                "steam_install_background", "steam_vr_support", "retro_extras",
                "mic_state", "mic_mute", "power_sleep",
                "store_prices", "store_dlc", "store_dlc_known", "store_list", "buy_on_steam", "buy_at_shop", "steam_activate_product", "store_window_fallback",
                "warp_settings", "launchers_mark", "launchers_after_game",
                "lgtv_discover", "lgtv_pair", "lgtv_status", "lgtv_forget", "lgtv_wake", "lgtv_sleep", "lgtv_switch", "lgtv_turn_on",
                "fps_status", "fps_setup", "fps_reading", "perf_overlay_set", "opti_state", "opti_install", "opti_remove", "opti_configure",
                "lossless_profile_save", "steam_input_open", "guide_videos", "guide_list", "guide_read",
                "steam_dlc_list", "steam_dlc_switch", "steam_download_cancel", "steam_controller_layout", "launch_skip_known", "rom_to_recycle_bin", "steam_uninstall_window",
                "launcher_override_get", "launcher_override_set", "launcher_override_clear", "launcher_pick_program",
                "boxart_clean", "boxart_region_set", "emulator_save_state",
                "steam_owns", "steam_follow_downloads",
                "podcast_search", "podcast_feed",
                "vibepollo_state", "vibepollo_service", "vibepollo_read", "vibepollo_configure", "vibepollo_add_apps", "vibepollo_pair", "vibepollo_restart",
                "stream_mute_outputs",
                "wiimote_pointer", "emulator_hotkeys", "emulator_action",
                "sources_list", "sources_test", "sources_add", "sources_remove", "sources_search", "sources_fetch", "sources_jobs", "sources_cancel", "sources_clear_finished",
                "health_system", "health_fix", "backup_list", "backup_create", "backup_restore_settings", "backup_restore_saves", "backup_notes", "core_started",
                "ha_test", "ha_publish", "ha_fire", "ha_listen", "ha_stop", "ha_status", "ha_streaming", "ha_service", "ha_entity_state",
                "capture_configure", "capture_button", "capture_now", "capture_overlay_state", "capture_status", "capture_game_bar_set",
                "captures_list", "capture_share", "capture_recycle", "pip_place", "pip_close", "voice_start", "voice_stop",
                "mcp_status", "mcp_set_enabled", "mcp_set_allow_writes", "mcp_set_network", "desktop_show", "desktop_restore",
                "forge_overview", "forge_tile", "forge_game", "forge_set_enabled", "forge_order", "forge_plugins", "forge_swap", "forge_profile", "forge_next_profile", "forge_remove", "forge_browse", "forge_install", "forge_install_framework", "forge_jobs", "forge_job_cancel", "forge_jobs_clear", "forge_fomod_finish", "forge_nexus_open", "forge_nexus_status", "forge_requirements", "forge_check_updates", "forge_update", "forge_saves", "forge_save_now", "forge_save_restore", "forge_before_play", "forge_session", "forge_last_good", "forge_offline_launch", "forge_storage", "forge_free", "forge_phone_start", "forge_phone_status", "forge_phone_stop", "forge_legacy", "forge_legacy_import", "forge_legacy_skip", "forge_rom_choice",
                "forge_overview", "forge_tile", "forge_game", "forge_set_enabled", "forge_order", "forge_plugins", "forge_swap", "forge_profile", "forge_next_profile", "forge_remove", "forge_browse", "forge_install", "forge_install_framework", "forge_jobs", "forge_job_cancel", "forge_jobs_clear", "forge_fomod_finish", "forge_nexus_open", "forge_nexus_status", "forge_requirements", "forge_check_updates", "forge_update", "forge_saves", "forge_save_now", "forge_save_restore", "forge_before_play", "forge_session", "forge_last_good", "forge_offline_launch", "forge_storage", "forge_free", "forge_phone_start", "forge_phone_status", "forge_phone_stop", "forge_legacy", "forge_legacy_import", "forge_legacy_skip", "forge_rom_choice", "forge_loader_launch",
                "control_state", "control_live", "control_profiles", "control_profile", "control_profile_save",
                "control_profile_new", "control_game_profile", "control_profile_choose", "control_game", "control_show_all",
                "download_queue_state", "download_queue_act", // Core 3.3.0
                "steam_install_begin", "boxart_banners", "catalog_art", "catalog_details",
                "pip_glide", "pip_duck",
                "ytm_speed_dial", "ytm_podcasts", "ytm_podcast_show", "ytm_station",
                "ytm_home", "ytm_song_info", "ytm_lyrics", "ytm_rate", "ytm_save", "ytm_explore",
                "warp_launcher_state", "warp_launcher_step_aside", "lgtv_legacy", "lgtv_firewall", "lgtv_firewall_open",
                "screen_probe",
                "warp_launcher_hide",
                "store_exclusives", "store_not_on_steam", "store_open_exclusive",
                "resume_state", "resume_check", "resume_suspend", "resume_resume", "resume_release", "resume_force_close",
                "pip_dock", "pip_big", "pip_reveal",
                "pip_youtube", "pip_youtube_do", "pip_youtube_fit",
                "steam_install_open",
                "steam_downloads_open",
                "bluetooth_state", "bluetooth_set",
                "ha_ask", "ha_assistants", "power_guard_allow",
                "app_force_close",
                "shortcuts_in_games", "shortcut_mute",
                "steam_app_types",
                "ha_speak",
                "bluetooth_devices", "bluetooth_audio_connect", "quick_extras", "quick_extra_set", "quick_network",
                "core_settings_recovery", "core_settings_restore", "core_settings_start_fresh",
                "steam_download_check", "steam_download_try",
                "music_library_saved", "music_library_refresh", "music_library_counts", "ytm_collection", "ytm_search",
                "ytm_ready", "music_self_check",
                "core_mic_mute_toggle", "core_mic_state", "core_mic_auto", "core_tour_report",
                "resume_picture",
                "ha_hub", "ha_home_call", "ha_home_confirm",
                "ytm_watch_stream",
                "buy_on_xbox", "store_owned_now", "store_window_close", "store_rotation_list",
                "shortcuts_front_game",
                "voice_cancel", "voice_model_state", "voice_model_download", "voice_model_cancel", "voice_check", "voice_duck",
                "core_mic_devices", "core_mic_use",
                "home_keys_status", "home_keys_restart_steam",
                "steam_desktop_status", "steam_desktop_restart_steam",
                "forge_legacy_assign",
                "store_deal_sources",
                "ingame_context", "ingame_action", "ingame_log", "ingame_dial", "ingame_dial_state", "ingame_clip_set",
                "pad_pictures_state", "pad_pictures_pick", "pad_check_save", "pad_check_list", "pad_check_rumble", "wiimote_check_buzz", "wiimote_buzz_set",
                "control_gyro_calibrate", "control_gyro_state", "control_flick_test", "control_hud_state", "control_hud_jarvis",
                "control_steam_layouts", "control_steam_layout_use", "control_profile_places", "control_profile_export", "control_profile_files", "control_profile_import",
                "steam_size_before", "steam_sizes_known",
                "ytm_playlists", "ytm_add_to_playlist", "ytm_credits", "music_lyrics_timed",
                "saves_status", "saves_turn_on", "saves_before_play", "saves_after_play", "saves_before_resume", "saves_choose",
                "romm_pair_state", "romm_pair", "romm_forget_password", "romm_unpair",
                "emu_versions", "emu_go_back", "emu_allow_update",
                "ps2_card_state", "ps2_card_switch", "ps2_card_back",
                "emulation_readiness", "emulation_play_check", "romm_fetch_bios", "disc_state", "disc_next",
                "picture_status",
                "guitar_state",
                "ps4_setup", "ps4_modules", "romm_collections",
                "saves_history", "saves_go_back", "saves_overview", "handhelds_list",
                "romm_pair_start", "romm_pair_poll", "romm_pair_cancel",
                "core_mic_list", "core_mic_order", "core_mic_meter", "core_mic_hear_yourself",
                "ha_lights_read", "ha_lights_start", "ha_lights_end", "ha_lights_following",
                "phone_send_start", "phone_send_status", "phone_send_stop",
                "steam_quiet_status", "steam_quiet_restart",
                "core_screens", "core_screen_try", "core_screen_keep", "core_screen_done",
                "core_drivers", "core_driver_remove",
                "direct_downloads_state", "direct_downloads_set", "direct_downloads_try", "direct_downloads_usual",
                "install_places", "install_place_ready", "steam_licence_before", "steam_licence_agree",
                "store_saves", "store_saves_bring_back",
                "emu_core_copies", "emu_move_copy", "emu_xbox_to_xbased", "emu_xbox_state", "emu_xbox_back", "emu_cemu_choices", "emu_cemu_choose", "emu_patches_now",
                "xbox_friends_read", "xbox_game_bar_open", "xbox_messages_inbox", "xbox_messages_thread", "xbox_messages_send",
                "core_second_screen", "core_tv_state", "core_tv_do", "core_monitor_state", "core_monitor_do", "core_two_screens", "core_two_screens_swap", "core_dock_show", "core_dock_gate", "core_dock_measure", "core_second_open_state", "core_second_arm", "core_second_move", "core_controller_move",
                "emu_console_folder", "emu_dead_emulators",
                "livetv_keep", "livetv_hz", "livetv_hz_restore", "scores_games",
                "simkl_status", "simkl_connect_start", "simkl_connect_poll", "simkl_disconnect", "simkl_scrobble", "simkl_playback",
                "stremio_skip_frame",
                "core_coming_details", "core_series_search", "core_store_games", "core_release_states", "core_vr_state", "core_workshop_items", "core_port_shortcuts", "core_port_open", "core_port_link", "core_vr_start", "core_workshop_open",
                "four_k_check", "four_k_fill", "four_k_restore",
                "anticheat_check",
                "recycled_list", "recycled_clear", "amd_driver_newest",
                "sharper_shaders", "yt_picture_set",
                "parsec_state", "parsec_set_hosting", "parsec_open", "parsec_accept", "dated_log_add", "dated_log_starts",
                "ytm_history_days",
                "pip_youtube_time", "stremio_skip_want",
                "adult_found", "adult_ids_set", "adult_steam_private", "adult_friends_before", "adult_friends_after",
                "core_forza_listen", "core_forza_stop", "core_forza_state", "core_forza_gate", "core_missable_progression", "core_button_names",
                "ra_guide_page", "guide_manual", "guide_manual_page",
                "core_monitor_brightness_soft", "core_monitor_try_hz", "core_sleep_watch", "core_night_youtube",
                "ytm_goto", "ytm_skip_fade", "pip_game_share", "ytm_save_playlist",
                "youtube_lists", "youtube_search", "youtube_list_act", "youtube_resume_next", "youtube_skip_refresh",
                "core_activities_picture",
                "amd_watch_start", "amd_watch_state", "core_hang_note",
                "emulation_file_gone",
            ])
            .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
    ),
)
.expect("failed to run the Tauri build script")
