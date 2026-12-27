//! Desktop floating focus clock window + multi-monitor safe placement + system tray support.
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder,
};

const WIDGET_LABEL: &str = "focus-widget";

fn clamp_to_monitors(app: &tauri::AppHandle, x: i32, y: i32, w: i32, h: i32) -> (i32, i32) {
    if let Ok(monitors) = app.available_monitors() {
        for m in &monitors {
            let pos = m.position();
            let size = m.size();
            let left = pos.x;
            let top = pos.y;
            let right = pos.x + size.width as i32;
            let bottom = pos.y + size.height as i32;
            if x >= left - 40 && x <= right - 40 && y >= top - 40 && y <= bottom - 40 {
                return (
                    x.clamp(left, (right - w).max(left)),
                    y.clamp(top, (bottom - h).max(top)),
                );
            }
        }
        if let Some(primary) = monitors.first() {
            let pos = primary.position();
            let size = primary.size();
            return (
                (pos.x + size.width as i32 - w - 28).max(pos.x),
                (pos.y + 72).min(pos.y + size.height as i32 - h - 28),
            );
        }
    }
    (x.max(20), y.max(20))
}

#[tauri::command]
pub async fn v2_focus_widget_open(
    app: tauri::AppHandle,
    always_on_top: bool,
    x: Option<i32>,
    y: Option<i32>,
) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window(WIDGET_LABEL) {
        let _ = existing.set_always_on_top(always_on_top);
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }
    let width = 300.0;
    let height = 98.0;
    let builder = WebviewWindowBuilder::new(
        &app,
        WIDGET_LABEL,
        WebviewUrl::App("index.html?window=focus-widget".into()),
    )
    .title("专注时钟")
    .inner_size(width, height)
    .resizable(false)
    .decorations(false)
    .always_on_top(always_on_top)
    .skip_taskbar(false);

    let win = builder
        .build()
        .map_err(|e| format!("无法打开悬浮专注时钟：{e}"))?;
    let (cx, cy) = if let (Some(px), Some(py)) = (x, y) {
        clamp_to_monitors(&app, px, py, width as i32, height as i32)
    } else {
        clamp_to_monitors(&app, 999999, 72, width as i32, height as i32)
    };
    let _ = win.set_position(PhysicalPosition::new(cx, cy));
    Ok(())
}

#[tauri::command]
pub async fn v2_focus_widget_close(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(WIDGET_LABEL) {
        let _ = win.close();
    }
    Ok(())
}

#[tauri::command]
pub async fn v2_focus_widget_set_top(
    app: tauri::AppHandle,
    always_on_top: bool,
) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(WIDGET_LABEL) {
        win.set_always_on_top(always_on_top)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn v2_focus_widget_resize(app: tauri::AppHandle, compact: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(WIDGET_LABEL) {
        let size = if compact {
            tauri::LogicalSize::new(208.0, 54.0)
        } else {
            tauri::LogicalSize::new(300.0, 98.0)
        };
        win.set_size(size).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn v2_focus_widget_focus_main(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
        let _ = main.emit("v2:focus-restore-main", ());
    }
    Ok(())
}

#[tauri::command]
pub async fn v2_focus_widget_position(app: tauri::AppHandle) -> Result<Option<(i32, i32)>, String> {
    if let Some(win) = app.get_webview_window(WIDGET_LABEL) {
        if let Ok(pos) = win.outer_position() {
            return Ok(Some((pos.x, pos.y)));
        }
    }
    Ok(None)
}

#[tauri::command]
pub async fn v2_focus_broadcast(
    app: tauri::AppHandle,
    event: String,
    payload: serde_json::Value,
) -> Result<(), String> {
    let _ = app.emit(&event, payload);
    Ok(())
}

pub fn setup_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let focus = MenuItem::with_id(app, "focus", "打开专注模式", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "彻底退出 Local Workbench", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &focus, &quit])?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("Local Workbench")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.unminimize();
                    let _ = w.set_focus();
                }
            }
            "focus" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.unminimize();
                    let _ = w.set_focus();
                    let _ = w.emit("v2:focus-restore-main", ());
                }
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let _ = builder.build(app)?;
    Ok(())
}
