use super::tmux_conf_body;

#[test]
fn mouse_apps_get_ctrl_drag_and_right_click_menus_stay_open() {
    let body = tmux_conf_body(5000);
    assert!(body.contains("bind -T root C-MouseDrag1Pane if -F '#{mouse_any_flag}' { send -M } { new-pane -M }"));
    // tmux before 3.8 has neither new-pane nor these menus' flags, and would
    // drop the whole file over them: both sit in one %if on the version.
    let lines: Vec<&str> = body.lines().collect();
    let open = lines.iter().position(|l| l.starts_with("%if ")).unwrap();
    assert!(lines[open].starts_with("%if \"#{m/r:") && lines[open].ends_with(",#{version}}\""));
    assert_eq!(lines.last(), Some(&"%endif"));
    assert_eq!(lines.iter().filter(|l| l.starts_with('%')).count(), 2, "one block");
    for needs_38 in ["new-pane", "display-menu", "move-pane -P"] {
        assert!(lines[..open].iter().all(|l| !l.contains(needs_38)), "{needs_38} outside the 3.8 block");
        assert!(lines[open..].iter().any(|l| l.contains(needs_38)), "{needs_38}");
    }
    let menus: Vec<&str> = body.lines().filter(|l| l.contains("MouseDown3")).filter(|l| l.contains("display-menu")).collect();
    assert_eq!(menus.len(), 6, "pane, status and status-left menus, with and without Alt");
    assert!(menus.iter().all(|l| !l.contains("display-menu -T") && !l.contains("display-menu -t")), "every menu has -O");
    // tmux 로 직접 읽어 보는 확인용 (cargo test 뒤 `tmux -f` 로 읽어 본다)
    std::fs::write(std::env::temp_dir().join("nabiman-tmux-conf-test.conf"), body).unwrap();
}
