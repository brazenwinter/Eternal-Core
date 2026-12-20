// Included by build.rs in place of `tauri_build::build()`: the same build, plus the permissions of
// Core's "eternal" plugin (src/eternal/mod.rs). Keep this command list in step with generate_handler! in mod.rs.
tauri_build::try_build(
    tauri_build::Attributes::new().plugin(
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
                "boxart_clean", "boxart_region_set", "emulator_save_state",
                "store_shop_offers", "steam_owns", "steam_follow_downloads",
                "podcast_search", "podcast_feed",
                "vibepollo_state", "vibepollo_service", "vibepollo_read", "vibepollo_configure", "vibepollo_add_apps", "vibepollo_pair", "vibepollo_restart",
                "stream_mute_outputs",
                "wiimote_pointer", "emulator_hotkeys", "emulator_action",
                "sources_list", "sources_test", "sources_add", "sources_remove", "sources_search", "sources_fetch", "sources_jobs", "sources_cancel", "sources_clear_finished",
                "health_system", "health_fix", "backup_list", "backup_create", "backup_restore_settings", "backup_restore_saves", "backup_notes", "core_started",
                "ha_test", "ha_publish", "ha_fire", "ha_listen", "ha_stop", "ha_status", "ha_streaming",
                "capture_configure", "capture_button", "capture_now", "capture_overlay_state", "capture_status", "capture_game_bar_set",
                "captures_list", "capture_share", "capture_recycle", "pip_place", "pip_close", "voice_start", "voice_stop",
                "mcp_status", "mcp_set_enabled",
            ])
            .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
    ),
)
.expect("failed to run the Tauri build script")
