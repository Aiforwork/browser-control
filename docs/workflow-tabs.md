# Multi-tab workflow (T52)

`bench/scenario-runner.mjs` co the chay mot scenario tren nhieu tab logic. Moi
tab logic co ten rieng; moi step chon tab bang `tab`. Runner mo tab, map ten
sang `tabId`, va dong dung nhung tab no tao ra.

Khong them quyen `tabGroups`, khong them tool, khong doi contract 45 tool.

## Schema

```json
{
  "name": "multi-tab-login-spa",
  "tabs": {
    "login": { "url": "{{base}}/login" },
    "app": { "url": "{{base}}/spa" }
  },
  "steps": [
    { "tab": "login", "tool": "set_value", "args": { "selector": "#email", "value": "agent@test.dev" } },
    { "tab": "login", "tool": "click", "args": { "selector": "#login" } },
    { "tab": "app", "tool": "click", "args": { "selector": "#load" } },
    { "tool": "assert", "args": { "selector": "#status", "assertState": "visible" } }
  ]
}
```

- `tabs`: object co thu tu. Ten hop le: 1-64 ky tu `[A-Za-z0-9_-]`, bat dau
  bang chu/so. Ten so sanh khong phan biet hoa/thuong, nen `login` va `Login`
  bi tu choi la trung ten.
- `tabs.<name>.url`: bat buoc; http(s) hoac template cua runner (`{{base}}/...`,
  `{{now}}`, `{{nowMinus5000}}`, `{{nowMinus30000}}`).
- `step.tab`: tuy chon. Thieu `tab` thi step chay tren tab khai bao dau tien.
  `tab` khong ton tai, hoac `step.tab` xuat hien khi scenario khong co `tabs`,
  la loi schema (runner khong doan).
- `url` o cap scenario va `tabs` loai tru nhau. Scenario cu chi co `url` giu
  nguyen hanh vi mot tab.

Vi du that: `bench/scenarios/tabs.json`.

## Runner lam gi

1. Doc file, validate phan multi-tab truoc khi mo bat cu tab nao.
2. Mo tung tab logic dung mot lan bang `tabs_open` (`waitUntil: "load"`,
   `active: false`), luu `name -> tabId`. `tabs_open` tra ve `tabId` trung voi
   tab khac la loi, khong map mo.
3. Moi step resolve `tab` (mac dinh tab dau), truyen `tabId` cua tab do. Cac
   arg khac giu nguyen, van qua `subst` (`{{base}}`, ...).
4. Step loi thi log/row ghi ro tab logic + so thu tu step:

   ```text
   FAIL tab "app" step 2 (assert): E_ASSERTION_FAILED: ...
   ```

5. `finally`: chi dong cac `tabId` runner da tao (moi id mot lan). Tab co san
   cua nguoi dung khong bi dong. `release` van duoc goi de giai phong lease cua
   client runner nhu hanh vi cu.
6. Ghi `bench/last-scenario.json` nhu cu; ket qua co them `tabs` (danh sach ten)
   va `rows[].tab`.

CLI khong doi:

```powershell
node bench/scenario-runner.mjs --scenario bench/scenarios/tabs.json
node bench/scenario-runner.mjs --all
node bench/scenario-runner.mjs bench/scenarios/tabs.json --browser oc1
```

## Helper thuan (khong can Chrome)

Trong `lib/workflow.js`:

| Ham | Viec |
|---|---|
| `validateScenarioTabs(scenario)` | Loi schema `tabs` + `step.tab` (mang rong = hop le) |
| `validateScenario(scenario)` | Schema day du, da bao gom phan tabs |
| `planScenarioTabs(scenario)` | `{legacy, primary, tabs:[{name,url,primary}]}` |
| `resolveStepTab(step, scenario)` | `{name, legacy, defaulted}` hoac `{error}` |
| `tabStepLabel(step, index, name)` | Nhan loi `tab "x" step N (tool)` |
| `tabCleanupList(created)` | Danh sach `tabId` duoc phep dong, da dedupe |

`validateScenarioTabs` duoc runner dung de chi tu choi file sai schema tab;
scenario legacy khong bi chan boi cac rule khac (giu tuong thich nguoc).

## Test

```powershell
npm test                                  # unit: schema, mapping, cleanup
node test/live/workflow-tabs.mjs          # live: 2 tab + failure + cleanup
npm run live:tabs                         # alias cua lenh tren
npm run scenario -- bench/scenarios/tabs.json
```

`test/live/workflow-tabs.mjs` mo mot tab sentinel truoc, chay runner voi 2 tab
logic, roi kiem tra:

- `OPEN`/`CLOSE` dung 2 tab, ten va `tabId` khop;
- step `#login` chi thanh cong o tab `login`, `#load` chi o tab `app`;
- scenario loi co `FAIL tab "app" step 2 (assert)`, va ca 2 tab van duoc dong;
- sentinel van mo, khong `tabId` nao cua runner bi leak.

## Bang chung live (2026-10-25)

- `node test/live/workflow-tabs.mjs` tren extension **v2.14.0** (Chrome 155):
  PASS. 2 tab logic, 6/6 step; scenario loi bao
  `FAIL tab "app" step 2 (assert)`; cleanup dong 4 tab runner tao qua 2 luot;
  sentinel tab co san van mo.
- Worktree chua reload extension. Runner la Node local, chi dung
  `tabs_open`/`tabs_close` co tu v2.13, nen khong can build extension moi.

## Gioi han

- Khong dung `tabGroups`, khong to mau/nhom tab. Ten tab chi la map trong runner.
- Khong co tool moi de assert xuyen tab; moi step van la mot tool call tren mot
  `tabId`.
- Tab duoc mo `active: false`. Neu action can tab foreground (mot so trang chan
  background), them `"activate": true` vao arg cua action hoac goi
  `tabs_activate` trong scenario.
- Popup/trang do `window.open` mo ra khong tu dong thanh tab logic; can khai
  bao URL truoc hoac them buoc `tabs_open` thu cong (khong thuoc runner T52).
- Runner chi dong tab no tao. Neu `tabs_close` bi Chrome tu choi tam thoi
  ("Tabs cannot be edited right now"), runner log `WARN close ...` va khong
  dong tab khac.
