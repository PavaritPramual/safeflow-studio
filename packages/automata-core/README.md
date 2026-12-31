# Automata Core 0.2.0 · จุดเชื่อม SafeFlow Studio

ไลบรารี Rust แบบ synchronous รับสถานะหนึ่งครั้งแล้วคืนคำตัดสินและผลทำนาย
API เป็นเจ้าของเวลา ประวัติ การเรียงคำขอ และการเปลี่ยนอุปกรณ์จริง

## J3 · A02 สำหรับ Rust API

ใช้ `evidence::pilot_semantic_hash()` กับตัวประเมิน `decide` และ `evidence::pilot_trace_digest(&steps)` กับขั้นที่บันทึกจริงในรอบ pilot ดู [ชนิดข้อมูล วิธีรันและผล A02](docs/evidence/a02/README.md) ก่อนเชื่อม API กับเว็บ

## เตรียม 0.3.0 · T2 และ T3

- `home::inspect_fixture` ตรวจนิยาม T1 และข้อมูลที่สร้างจากโมเดล pilot ในหน่วยความจำ ใช้ Serde อ่านข้อมูลและ sha2 ตรวจ SHA-256 ของนิยามหลังจัดรูป ขอบเขต JCS จำกัดเฉพาะนิยาม ASCII และจำนวนเต็มที่แทนได้ตรง ไม่มีการใช้ค่า semanticHash แทน oracleHash หรือ digest ของ trace
- `home::validate_candidate` ตรวจโมเดลที่สร้างใน Rust เทียบกับทะเบียนบ้าน รวม initial, binding, reset และเนื้อหากฎ ใช้ก่อนนำตัวอย่างเข้าทดสอบ ส่วน `decide_with` ยังเป็นทางป้อนโมเดลทดลองโดยตรงเพื่อทดสอบการกลายพันธุ์ ห้ามใช้เป็นการรับรองฉบับหรือเปิดให้ผู้เรียกภายนอกเลือกโมเดล
- [ผลตรวจและวิธีรันซ้ำ](docs/core-030-checks.md) มีขั้นตอนตรวจ T1 จากสาขาตัวอย่างแยก และหลักฐาน S7 จาก UPPAAL บนเครื่องทดสอบ ดู [ข้อยุติ J2](../../docs/experiments/0.3.0/J2-acceptance.md) สำหรับตัวอย่างที่รวมแล้ว

## รันทดสอบโดยไม่แก้ workspace

จากโฟลเดอร์ `packages/automata-core` ใช้ Rust 1.96 พร้อม rustfmt และ Clippy รัน `cargo fetch --locked` จากราก repo ครั้งแรกเพื่อเตรียม dependency ใน cache

```sh
./check-isolated.sh --nocapture --test-threads=1
```

สคริปต์คัดลอก manifest, src, tests, examples และข้อมูลทดสอบ A02 ที่ต้องใช้ไปโฟลเดอร์ชั่วคราว ตรวจ format รันเทสต์แบบ offline
แล้วตรวจ Clippy โดยถือ warning เป็นข้อผิดพลาด จากนั้นลบเฉพาะสำเนาชั่วคราว
`--nocapture` แสดงผลรายคำสั่งและ `--test-threads=1` ให้พิมพ์เรียงกัน
หลังรวม workspace ให้ตรวจเพิ่มด้วย `cargo test --workspace --locked` ที่ราก repo
และดูว่ามีชุดทดสอบ automata-core ในผลลัพธ์

## สำหรับ Pavarit

เทียบชนิดข้อมูลกับ [API ที่ deb2315](https://github.com/PavaritPramual/safeflow-studio/blob/deb2315e99a08e65a585313f33ede444116085c8/apps/api/src/decision.rs)
ฝั่ง API เพิ่มสมาชิก `packages/automata-core` ใน workspace และ dependency
`automata-core = { path = "../../packages/automata-core" }` ใน apps/api แล้วปรับ lockfile และ Dockerfile ให้คัดลอก crate ด้วย

ฟังก์ชันหลักคือ `automata_core::decide(request: DecisionRequest) -> Decision`
ตัวอย่างแปลงข้อมูลขาเข้าในฝั่ง API โดยใช้ชื่อชนิดข้อมูลเดิมใน `decision.rs`

```rust
use automata_core as core_lib;
use safeflow_api::decision::{DecisionRequest, HomeCommand};

fn evaluate(input: DecisionRequest) -> core_lib::Decision {
    let mut clocks = core_lib::Clocks::new();
    if let Some(ms) = input.clocks.ac_rest_ms {
        clocks.insert("acRestMs".into(), ms);
    }
    let state = input.state;
    core_lib::decide(core_lib::DecisionRequest {
        model: core_lib::Reference::new(input.model.id, input.model.version),
        rules: input.rules.iter()
            .map(|r| core_lib::Reference::new(r.id, r.version)).collect(),
        state: core_lib::home::state(state.window_open, state.ac_on, state.fan_on),
        time_ms: input.time_ms,
        clocks,
        command: match input.command {
            HomeCommand::AcOff => "ac.off",
            HomeCommand::FanOn => "fan.on",
        }.into(),
    })
}
```

ตัวอย่างนี้คืนชนิดของ Core ให้แปลงผลกลับเป็น `safeflow_api::decision::Decision`
ใน closure ที่ส่งให้ `router_with_core` อีกขั้น ห้ามใช้คำตอบที่กำหนดไว้ล่วงหน้าในเส้นทางจริง

| Core | การแปลงที่ API |
| --- | --- |
| `d.outcome()` | match ตาม Outcome::Allow, Deny, Invalid ก่อนย้ายค่าออกจาก d |
| `d.reason_code.as_str()` | ส่งเป็น reasonCode เช่น POST_STATE_VIOLATION เพิ่มฟิลด์ใน DTO ฝั่ง API ซึ่งที่ deb2315 ยังไม่มี |
| `d.reason` | ข้อความอธิบาย หลีกเลี่ยงการใช้ข้อความเป็นเงื่อนไขในโปรแกรม |
| `d.rule_id`, `d.transition_id` | รหัสกฎและลูกศรเมื่อเกี่ยวข้อง สำหรับ allow ต้องมี transition เสมอ |
| `d.violated_rule_ids` | กฎที่ผิด **ก่อน** สั่ง เฉพาะคำขอที่ประเมินได้ กรณี invalid ยังสรุปการละเมิดไม่ได้ |
| `d.next_state` | มีเฉพาะ allow แปลง windowOpen, acOn, fanOn เป็น DeviceState เก็บ predictedState |
| `d.reset` | รายชื่อนาฬิกาที่คาดว่าจะ reset เมื่อสำเร็จ ให้เริ่มจับเวลาจริงตามการเปลี่ยนจากเปิดเป็นปิดที่สังเกตได้ |

ใช้คำสั่งที่ผ่านกับ Simulator แยกจากผลทำนาย แล้วอ่าน observedState กลับมาเทียบ
deny และ invalid ต้องงดเรียกอุปกรณ์ หากอนุญาตแต่แปลงสถานะหรือรหัส transition ไม่สำเร็จให้หยุดก่อนสั่งอุปกรณ์
API คุม expectedRunId และ requestId รวมทั้งประมวลผลเหตุการณ์ภายนอกก่อนคำสั่งเมื่อเวลาจำลองตรงกัน

## อ่านโค้ดตามลำดับ

1. [lib.rs](src/lib.rs) เปิดเผยชนิดข้อมูลและฟังก์ชันที่นำไปใช้จาก crate อื่น
2. [decision.rs](src/decision.rs) จับคู่ ReasonCode กับ Outcome ทั้ง 12 รหัส เก็บรหัสครั้งเดียว เรียก outcome() เพื่ออ่านผล
3. [model.rs](src/model.rs) นิยามข้อมูลและตรวจโมเดล [home.rs](src/home.rs) กำหนดบ้านและ policy profile แยกกัน
4. [engine.rs](src/engine.rs) เริ่มที่ decide จากนั้น decide_with เลือกกฎ ตรวจข้อมูล เลือกเส้นด้วย select_transition และทำนายด้วย predict
5. [pilot.rs](tests/pilot.rs) เทียบค่าที่คาดจากนโยบายกับผลจริงทีละกรณี

### นิยามที่เสนอให้ตรวจร่วมกัน

ใช้ Automata รายอุปกรณ์ หนึ่ง field แบบ Boolean มีสอง location แต่ละขณะเลือกตำแหน่งเดียวจาก
`state[field] == value` ดังนั้นบ้าน 110 มี window-open, ac-on และ fan-off ทำงานพร้อมกัน
สถานะผิดกฎเป็นผลจากการประเมินหลายอุปกรณ์ ผู้ทดลองเปิดหน้าต่างได้ผ่าน external event ของ Simulator
ข้อมูลตำแหน่งบนหน้าจออยู่นอกโมเดลนี้

ตัวอย่างโมเดลบ้านในรูปแบบ JSON สำหรับหารือเรื่อง Editor ส่วนที่รันจริงใช้ Rust structs
ยังไม่มีตัวอ่าน JSON และยังไม่ได้ตรึงรูปแบบไฟล์

```json
{
  "profile": {
    "model": {"id": "smart-home", "version": 1},
    "requiredRules": [{"id": "window-ac", "version": 1}]
  },
  "model": {
    "reference": {"id": "smart-home", "version": 1},
    "initialState": {"windowOpen": false, "acOn": true, "fanOn": false},
    "locations": [
      {"id": "window-closed", "field": "windowOpen", "value": false},
      {"id": "window-open", "field": "windowOpen", "value": true},
      {"id": "ac-on", "field": "acOn", "value": true},
      {"id": "ac-off", "field": "acOn", "value": false},
      {"id": "fan-off", "field": "fanOn", "value": false},
      {"id": "fan-on", "field": "fanOn", "value": true}
    ],
    "clocks": ["acRestMs"],
    "rules": [{
      "reference": {"id": "window-ac", "version": 1},
      "forbidden": {"windowOpen": true, "acOn": true},
      "reason": "The AC would be running with the window open.",
      "recoveryReason": "Turning off the AC restores the window-AC rule."
    }],
    "transitions": [{
      "id": "switch-ac-off", "event": "ac.off",
      "sourceId": "ac-on", "targetId": "ac-off",
      "guard": [], "update": {"acOn": false}, "reset": ["acRestMs"]
    }, {
      "id": "switch-fan-on", "event": "fan.on",
      "sourceId": "fan-off", "targetId": "fan-on",
      "guard": [], "update": {"fanOn": true}, "reset": []
    }]
  }
}
```

ลำดับการตรวจสำหรับ pilot

1. ตรวจ reference โมเดลและโครงสร้างเทียบ profile อิสระ หากลบกฎบังคับออกจากโมเดลก็ยังตรวจพบ
2. ตรวจฉบับกฎในคำขอก่อนตรวจว่าขาดกฎบังคับ จากนั้นตรวจฟิลด์สถานะและ clock ที่ส่งมา
3. คำสั่งที่ไม่รู้จักได้ UNKNOWN_COMMAND ถ้ารู้จักแต่ไม่มีต้นทางที่ active ได้ NO_ENABLED_TRANSITION แม้บ้านยังผิดกฎ
4. ประเมิน guard สถานะก่อนเวลา clock จำเป็นแต่หายได้ INVALID_CLOCK ส่วนเงื่อนไขไม่ผ่านได้ GUARD_NOT_SATISFIED
5. ตรวจเส้นทางซ้อนกันตั้งแต่โหลดข้อมูลและตรวจซ้ำตอนเลือกเส้น รองรับ ID ต่างกันระหว่างตำแหน่งคู่เดิมเมื่อ event ต่างหรือ guard แยกกันชัดเจน
6. คัดลอกเฉพาะ snapshot แล้วอัปเดตอุปกรณ์เดียว ตรวจทุกกฎที่เลือก หากยังผิดกฎให้ POST_STATE_VIOLATION พร้อม rule_id ของกฎแรกที่ผิดหลังทำนาย ถ้าแก้ได้ให้ RECOVERY_ALLOWED ที่เหลือเป็น TRANSITION_ALLOWED

ขอบเขต 0.2.0 มี ac.off และ fan.on เท่านั้น Guard เป็นเงื่อนไข AND ของ Boolean equality และเวลาขั้นต่ำ
การตรวจความกำกวมพิจารณาว่า guard อาจผ่านพร้อมกันได้โดยไม่วิเคราะห์การเข้าถึงจากสถานะเริ่มต้น
ตัวตรวจทบทวนโมเดลทุกคำขอ เน้นความชัดเจนกับโมเดลเล็ก ยังไม่มีผลวัดประสิทธิภาพ

### การตรวจข้อความเหตุผลและการระบุ transition

`Model::validate` ตรวจทั้ง `reason` และ `recovery_reason` ของทุกกฎ แม้คำสั่งที่กำลังประเมินจะใช้ข้อความเดียว
หาก `trim().is_empty()` เป็นจริง รวมถึงกรณีที่มีเพียงช่องว่าง แท็บ ขึ้นบรรทัดใหม่ หรือ Unicode whitespace
Core จะคืน `Invalid` ด้วยรหัสเดิม `INVALID_STATE` พร้อมข้อความบอกว่าขาดเหตุผลใด
และหยุดก่อนทำนายสถานะ จึงไม่มี `next_state` หรือรายการ reset ข้อความที่ผ่านจะคงรูปตามที่ผู้เขียนกฎระบุ

สำหรับคำสั่งเดียวกัน Core พิจารณาเฉพาะเส้นที่ต้นทางตรงกับสถานะปัจจุบัน แล้วตรวจเงื่อนไขอุปกรณ์ก่อนนาฬิกา

| ผลตรวจ | สิ่งที่ผู้เรียกจะได้รับ |
| --- | --- |
| มีเส้นที่ผ่านเพียงเส้นเดียว | ใช้เส้นนั้นทำนายสถานะและตรวจกฎ แม้เส้นอื่นจะไม่ผ่าน |
| มีเส้นจากต้นทางที่ตรงเพียงเส้นเดียว แต่ guard ไม่ผ่าน | `GUARD_NOT_SATISFIED` พร้อม `transition_id` ของเส้นนั้นและเหตุผลด้านอุปกรณ์หรือเวลา |
| มีหลายเส้นจากต้นทางที่ตรง แต่ทุกเส้นไม่ผ่าน | `GUARD_NOT_SATISFIED` และ `transition_id = None` พร้อมเหตุผลรวม หากเวลาพักยังไม่ครบ ข้อความจะระบุด้วย |
| ขาดนาฬิกาที่จำเป็นหลังผ่านเงื่อนไขอุปกรณ์ | `INVALID_CLOCK` พร้อม ID ของเส้นที่ต้องใช้นาฬิกา |
| เส้นซ้อนกันจนคำสั่งเดียวอาจผ่านได้หลายเส้น | `AMBIGUOUS_TRANSITION` ตั้งแต่ตรวจโมเดล |
| รู้จักคำสั่งแต่ไม่มีต้นทางที่ตรง | `NO_ENABLED_TRANSITION` ระบุชื่อปลายทางเมื่อทุกเส้นมีปลายทางเดียวกันเท่านั้น |

ตัวอย่างใน [diagnostics.rs](tests/diagnostics.rs) ใช้โมเดลทดสอบที่มีสองเส้นสำหรับ `fan.on`
เส้นแรกต้องเปิดหน้าต่าง อีกเส้นต้องปิดหน้าต่างและเปิดแอร์ เมื่อสถานะเป็น `000` ทั้งสองเส้นไม่ผ่าน
การสลับลำดับเส้นจึงต้องได้คำตัดสินและข้อความเดียวกัน โดยไม่มี ID ชี้ไปที่เส้นใดเส้นหนึ่ง

## ผลตรวจ Core โดยตรง

เกณฑ์ [เจ็ดแถวที่ ece7cb4](../../docs/experiments/rust-pilot-home-oracle-v1.0.md)
และ [16 คู่ที่บันทึกก่อนพัฒนา](docs/home-oracle-16.md) บน branch feat/rust-automata-core ฐาน 18c0d80
ผลด้านล่างมาจาก Rust 1.96.0 ในเครื่องเดียว ให้บันทึก SHA ของโค้ดหลัง commit แยกจาก SHA เกณฑ์

| กรณี | ms | ก่อน | คำสั่ง | ผล Core | reasonCode | nextState |
| --- | ---: | --- | --- | --- | --- | --- |
| H1 | 50 | 110 | ac.off | allow | RECOVERY_ALLOWED | 100 |
| H2 | 50 | 110 | fan.on | deny | POST_STATE_VIOLATION | ไม่มี |
| H3 | 75 | 100 | fan.on | allow | TRANSITION_ALLOWED | 101 |
| H4.1 | 50 | 110 | fan.on | deny | POST_STATE_VIOLATION | ไม่มี |
| H4.2 | 75 | 110 | fan.on | deny | POST_STATE_VIOLATION | ไม่มี |
| NEW-01 | 91 | 001 | fan.on | deny | NO_ENABLED_TRANSITION | ไม่มี |
| NEW-02 | 117 | 111 | ac.off | allow | RECOVERY_ALLOWED | 101 |

บิตเรียงหน้าต่าง แอร์ พัดลม เมื่อ deny ผู้เรียกคงสถานะเดิม ตัวอย่าง H2 จากการรันจริง

```text
H2 Deny Decision { reason_code: PostStateViolation, reason: "The AC would be running with the window open.", rule_id: Some("window-ac"), transition_id: Some("switch-fan-on"), violated_rule_ids: ["window-ac"], next_state: None, reset: [] }
```

- [validation.rs](tests/validation.rs) ตรวจข้อมูลหาย กฎบังคับ คำสั่งนอกโมเดล ลูกศรซ้อนกัน และการแปลงรหัส
- [clock.rs](tests/clock.rs) เพิ่ม ac.on เฉพาะโมเดลทดสอบ ผลที่ 179,999 / 180,000 / 180,001 ms คือ deny / allow / allow ใช้ประวัติที่ป้อนให้ ไม่ได้ทดสอบการเก็บประวัติของ Simulator
- [matrix.rs](tests/matrix.rs) ตรวจล่วงหน้าแยกจากเกณฑ์เจ็ดแถว ตรง 16/16 เมื่อตั้ง guard ผิดโดยเจตนาพบความต่างที่ 000 + fan.on เพียงคู่เดียว
- รอผลการรวม workspace, HTTP จริง, การทดสอบสองเครื่อง และ UPPAAL แยกต่างหาก
