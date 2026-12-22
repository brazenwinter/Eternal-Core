// Included by build.rs in place of `tauri_build::build()`: the same build, plus the permissions of
// Core's "eternal" plugin (src/eternal/mod.rs). Keep this command list in step with generate_handler! in mod.rs.
tauri_build::try_build(
    tauri_build::Attributes::new()
        // Core 2.2.0: test executables never get Tauri's resource manifest (it's linked into the app's own exe only), so
        // they stop at once on Windows with STATUS_ENTRYPOINT_NOT_FOUND (comctl32 v6 imports). For the CI test build
        // only (CORE_TEST_MANIFEST set), the same manifest is embedded by the linker in every target instead.
        .windows_attributes({
            println!("cargo:rerun-if-env-changed=CORE_TEST_MANIFEST");
            if std::env::var_os("CORE_TEST_MANIFEST").is_some() {
                let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/eternal/test-common-controls.manifest");
                println!("cargo:rerun-if-changed={}", manifest.display());
                println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
                println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
                tauri_build::WindowsAttributes::new_without_app_manifest()
            } else {
                tauri_build::WindowsAttributes::new()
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
                "lossless_profile_save", "steam_input_open", "guide_videos", "guide_chapters", "guide_list", "guide_read",
                "steam_dlc_list", "steam_dlc_switch", "steam_download_cancel", "steam_controller_layout", "launch_skip_known", "rom_to_recycle_bin",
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
                "control_state", "control_live", "control_profiles", "control_profile", "control_profile_save",
                "control_profile_new", "control_game_profile", "control_profile_choose", "control_game", "control_show_all",
                "steam_install_begin", "boxart_banners", "catalog_art", "catalog_details",
                "pip_glide", "pip_duck",
                "ytm_speed_dial", "ytm_podcasts", "ytm_podcast_show", "ytm_station",
                "ytm_home", "ytm_song_info", "ytm_lyrics", "ytm_rate", "ytm_save", "ytm_explore",
                "warp_launcher_state", "warp_launcher_step_aside", "lgtv_legacy", "lgtv_firewall", "lgtv_firewall_open",
                "screen_probe",
                "warp_launcher_hide",
                "store_exclusives", "store_not_on_steam", "store_open_exclusive",
                "resume_state", "resume_check", "resume_suspend", "resume_resume", "resume_release", "resume_force_close",
                "pip_dock", "pip_big",
                "steam_install_open",
                "bluetooth_state", "bluetooth_set",
                "ha_ask", "ha_assistants", "power_guard_allow",
                "app_force_close",
                "shortcuts_in_games", "shortcut_mute",
                "steam_app_types",
                "ha_speak",
                "bluetooth_devices", "bluetooth_audio_connect", "quick_extras", "quick_extra_set", "quick_network",
            ])
            .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
    ),
)
.expect("failed to run the Tauri build script")
