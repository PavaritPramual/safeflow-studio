# เปิด Rust API สำหรับทดลองบ้านจำลอง

รันจากราก repository ที่มีทั้ง `apps/api` และ `packages/automata-core` ใน Cargo workspace ใช้ Rust 1.96 หรือ Docker Engine ที่รัน Linux containers ได้

```sh
cargo test --workspace --locked
cargo run --locked -p safeflow-api
```

เมื่อเปิดด้วย Cargo ให้ใช้พอร์ต 3000 หากต้องการเปิดคู่กับ TypeScript ให้ใช้ Docker Compose ด้านล่าง ซึ่งเปิด Rust ที่พอร์ต 3001

```sh
docker compose -f compose.rust.yaml up --build -d
```

ลองเรียก API จาก PowerShell หลังเปิดด้วย Docker

```powershell
$base = 'http://127.0.0.1:3001/api/v1/home'
$run = Invoke-RestMethod "$base/reset" -Method Post -ContentType application/json -Body '{"requireRequestIds":true}'
$payload = @{ expectedRunId = $run.runId; requestId = [guid]::NewGuid().ToString(); type = 'window.open' } | ConvertTo-Json
Invoke-RestMethod "$base/events" -Method Post -ContentType application/json -Body $payload
# H2 followed by a recovery command in the same run. The evidence runner isolates H1 and H2.
foreach ($command in 'fan.on', 'ac.off') {
    $body = @{ expectedRunId = $run.runId; requestId = [guid]::NewGuid().ToString(); command = $command } | ConvertTo-Json
    Invoke-RestMethod "$base/commands" -Method Post -ContentType application/json -Body $body
    Invoke-RestMethod "$base/state"
}
Invoke-RestMethod "$base/runs/$($run.runId)"
```

ผลรีเซ็ตคือหน้าต่างปิด แอร์เปิด พัดลมปิด และ `timeMs = 0` หลังเปิดหน้าต่าง `fan.on` ต้องได้ `deny` และพัดลมยังปิด จากนั้น `ac.off` ต้องได้ `allow` แอร์ปิดแล้วหน้าต่างยังเปิด ส่วน `timeMs` คือเวลาของเหตุการณ์ล่าสุดในรอบ นาฬิกาในเทสต์ควบคุมได้และส่งเหตุการณ์ที่ 25 ms ประวัติรอบเดิมอ่านได้จนกว่าเซิร์ฟเวอร์จะหยุด

ใช้ `docker compose -f compose.rust.yaml down` เมื่อจบการทดลอง

## P2 · ทดลองอ่านรอบและกู้คำตอบ reset

สาขา `feat/p2-studio-0.3.0` เป็นงานแยกสำหรับตรวจ [C05 และ R14](core-contract.md#reset-gate) ตาม [เกณฑ์ S4](test-plan.md#reset) อิง [ตัวอย่าง CE29 ที่ 9977bec](https://github.com/PavaritPramual/safeflow-studio/blob/9977becf329e28a46a02c81de9e687805a1aab17/docs/experiments/0.3.0/studio/ce29-reset.json) รูปข้อมูลยังรอเทียบกับ T1 ก่อนรวมเข้า dev

ใช้บริการทดสอบแยกเมื่อเริ่มรอบแบบมี token เพราะหลังเริ่มสำเร็จคำขอ reset รุ่นเดิมจากเว็บ 0.2.0 จะได้ 409 จนกว่าจะเริ่ม process ใหม่ เก็บประวัติที่ต้องการก่อนหยุดบริการ รุ่นนี้เก็บรอบและ token ในหน่วยความจำของ Simulator เดียว

### อ่านและเริ่มรอบ

`GET /api/v1/home/state` คงรูปเดิม ส่วน `GET /api/v1/home/snapshot` อ่าน currentRunId กับ state จาก lock เดียว timeMs ใน state เป็นเวลาของสถานะที่เก็บไว้ ไม่ใช่เวลาที่ client อ่าน ใช้รหัสรอบจาก snapshot เพื่อเริ่มรอบใหม่ ตัวอย่าง PowerShell สำหรับบริการทดสอบบนพอร์ต 3000

```powershell
$base = 'http://127.0.0.1:3000/api/v1/home'
$before = Invoke-RestMethod "$base/snapshot"
$payload = @{
    expectedRunId = $before.currentRunId
    resetToken = [guid]::NewGuid().ToString()
    requireRequestIds = $true
} | ConvertTo-Json
$created = Invoke-RestMethod "$base/reset" -Method Post -ContentType application/json -Body $payload
$replay = Invoke-RestMethod "$base/reset" -Method Post -ContentType application/json -Body $payload
$created, $replay | Select-Object createdRunId,currentRunId,replayed,isCurrent
Invoke-RestMethod "$base/runs/$($before.currentRunId)"
```

ส่งครั้งที่สองเพื่อทดสอบกู้คำตอบที่หาย คาดว่า createdRunId เหมือนเดิมและ replayed เปลี่ยนเป็น true หากมีรอบใหม่แทรก isCurrent จะเป็น false และ currentRunId ชี้รอบล่าสุด ค่า state ในผล reset เป็นภาพเริ่มต้นของรอบที่สร้าง ห้ามนำผลเก่าทับหน้าจอ อ่าน snapshot ใหม่เมื่อจะใช้สถานะปัจจุบัน

| คำขอ | ผล |
| --- | --- |
| Legacy `{}` หรือ `{"requireRequestIds":true}` ในรอบเดิมที่ไม่มี token | คงผล `runId` และ `state` เดิม ตัวเลือก requireRequestIds ของ v1 ใช้บังคับ ID ตอนเขียนเท่านั้น |
| reset แบบติดตาม | ส่ง expectedRunId กับ resetToken ที่ไม่ว่างพร้อม requireRequestIds=true เริ่มรอบ 010 เวลา 0 และประวัติใหม่ว่าง ตรวจชื่อฟิลด์และชนิดก่อนใช้งาน ข้อมูลผิดรูปได้ 400 |
| token ที่ใช้แล้ว | ค้นข้ามรอบก่อนตรวจรอบปัจจุบัน คืนผลเดิมเมื่อเนื้อหาตรงกัน เปลี่ยน expectedRunId หรือเปลี่ยน requireRequestIds เป็น false ได้ 409 RESET_TOKEN_CONFLICT |
| token ใหม่อ้างรอบเก่า | 409 STALE_RUN คำขอพร้อมกันคนละ token ที่อ้างรอบเดียวกันมีผู้ชนะรายเดียว |
| reset แบบเก่าระหว่างรอบติดตาม | 409 RESET_TOKEN_REQUIRED คงสถานะและประวัติเดิม |
| เงื่อนไขเริ่มรอบไม่ผ่าน | 409 RUN_NOT_AUTHORIZED ไม่สร้างรอบและไม่จอง token |
| events และ commands | ตรวจรอบก่อนค้น requestId ภายในรอบนั้น ID เดิมกับคำขอเดิมคืนผลเดิมแม้รอบหยุด ไม่เขียนประวัติซ้ำ ID ชนหรือข้ามรอบได้ 409 |

Backend ใช้โมเดลบ้านที่มากับโปรแกรม ตรวจ validation และสถานะตั้งต้นก่อนเริ่มรอบติดตาม ข้อมูล binding ในประวัติรอบนี้ระบุโมเดลและรุ่น โดย governed=false และ buildId=null เพราะยังไม่มีหลักฐานเปิดใช้งาน AI การตรวจ Active กับ build ที่ถูกหรือผิดใช้ fixture ภายในเทสต์ R14 เท่านั้น ผู้ส่ง HTTP กำหนดสิทธิ์ โมเดล หรือ build เองไม่ได้

### หลักฐาน A02 ใน `GET /api/v1/home/runs/{run_id}`

รอบติดตามที่ใช้ตัวประเมินมาตรฐานผูก `binding.semanticHash` จาก Rust Core ตอนเริ่มรอบ เมื่ออ่านประวัติ API คำนวณ `traceDigest` ของสำเนาที่ตอบกลับตาม `traceSchema` รุ่น `safeflow.home-trace/1` รวมถึงรอบว่างและรอบที่จบแล้ว หากขาดหลักฐานที่จำเป็นจะไม่ส่งคู่ schema และ digest รอบ v1 และตัวประเมินที่ฉีดเข้ามาเพื่อทดสอบไม่มีแฮชของ pilot

[รูปแบบจาก Core](../packages/automata-core/docs/evidence/a02/README.md) ครอบคลุมแฮชนิยาม ลำดับ เวลา evaluatedAt สถานะอุปกรณ์ก่อนและหลัง เหตุการณ์หรือคำสั่ง รวม outcome, execution และ attemptCount ของคำสั่ง การตรวจใน Run History อาศัย Web Crypto และค่าที่มากับประวัติ ไม่ยืนยันแหล่งที่มา ข้อความเหตุผล รายละเอียดการ reset หรือรหัสคำขอ ไฟล์เดิมที่ไม่มี schema จะไม่ถูกคำนวณเติมย้อนหลัง

รัน `cargo test --locked -p safeflow-api --test home_http` เพื่อตรวจ CE28, CE29 และการคืนผลเหตุการณ์เก่าใน R11 แล้วรัน `cargo test --locked -p safeflow-api --lib r14` เพื่อตรวจลำดับการตรวจสิทธิ์และการรักษาประวัติ หากต้องย้อนงานให้เก็บแฟ้มรอบก่อนหยุด process แล้วกลับไปใช้ client และ API รุ่นเดิมพร้อมกัน

## P3 · เวลาและหลักฐานของรอบติดตาม (ร่างก่อน J2)

ทดสอบด้วย `cargo test --locked -p safeflow-api --test home_http --test time_evidence` ดู [HTTP](../apps/api/tests/home_http.rs) และ [ตัวอย่างออฟไลน์](../apps/api/tests/time_evidence.rs) แยกกัน

ในรอบที่เริ่มด้วย resetToken ให้ดูผลคำสั่งหรืออ่าน entries ในประวัติรอบหลังส่งเหตุการณ์ เวลาทั้งหมดเป็น ms จากจุดเริ่มรอบ เซิร์ฟเวอร์อ่าน receivedAt หลังแยกคำขอและ evaluatedAt หลังได้ lock ตัวจำลองในหน่วยความจำใช้เวลาเดียวกับ evaluatedAt เมื่อเปลี่ยนจริง (changedAt) และอ่านกลับ (observedAt) ช่องที่ไม่มีเหตุการณ์เป็น null ค่านี้ใช้บอกลำดับในตัวจำลอง ยังวัดความหน่วงของอุปกรณ์จริงหรือเศษ ms ไม่ได้

| สิ่งที่ตรวจ | ตัวอย่างที่ควรเห็น |
| --- | --- |
| เวลาย้อน | เปิดหน้าต่างที่ 65 แล้ว fan.on ถูกปฏิเสธที่ 165 จะได้ lastProcessedAt=165 และ lastStateWriteAt=65 รายการใหม่ที่ประเมินที่ 120 ถูกปฏิเสธก่อนเรียก Core ด้วย 409 TIME_REGRESSION การกู้คำตอบเดิมไม่เพิ่มรายการ |
| การเขียนซ้ำ | ปิดแอร์ที่ 50 เปิดหน้าต่างที่ 70 และรายงานเปิดซ้ำที่ 80 จะได้ lastStateWriteAt=80 แต่ lastChangeAt=70 และจุดเริ่มพักใน clockAfter ยังเป็น 50 |
| การยืนยันผล | clockBefore และ clockAfter แยกเวลาปิดจริงจาก reset ของโมเดล ดู proposedReset กับ confirmedReset และตรวจ attempts จากขอบอุปกรณ์ เมื่อข้ามการส่งจะเห็น attemptCount=0, readStatus=notRead และ observedState=null |
| ข้อเสนอ reset ผิด | ถ้า Core อนุญาตปิดแอร์โดยไม่มี reset ที่จำเป็น จะหยุดก่อนส่ง เก็บ allow และ skipped ตอบ 500 RESET_DIVERGENCE ใช้ requestId เดิมกู้ผลได้ |

ลำดับ Live ยึดลำดับที่ได้ lock ส่วน [Controlled](../apps/api/tests/fixtures/controlled-time.json) ใช้ตัวตรวจสำหรับเทสต์เท่านั้น แต่ละแถวเก็บลำดับ เวลา อินพุต ผลที่คาด บิต W/A/F หลังทำ และเวลาพักก่อนทำ ตรวจทั้งชุดก่อนเล่นซ้ำโดยไม่เรียงซ่อม ใช้ลำดับแทน ID ที่ต่างกันในแต่ละรอบ

[ตัวอย่างข้อผิดพลาด](../apps/api/tests/fixtures/device-failures.json) ย่อ M6 สองจังหวะและ CE31 จาก [P1 ที่ 9977bec](https://github.com/PavaritPramual/safeflow-studio/tree/9977becf329e28a46a02c81de9e687805a1aab17/docs/experiments/0.3.0/studio) พร้อม CE24 อ่านได้ 111 แทน 100 และ CE25 อ่านไม่ได้จึงไม่ใส่บิตให้ stateAfter ทั้งหมดเป็นข้อมูลคาดหมายสำหรับทดสอบรูปแบบ กรณี ac.on และ CE12-A ถึง D ยังใช้ตัวอย่างออฟไลน์ รอเทียบ T1 ที่ J2 ก่อนยืนยันสัญญาร่วม API จริงยังรับเฉพาะ ac.off และ fan.on

## การทดลองหลายรอบ

- ให้ Experiments เริ่มด้วย `POST /api/v1/home/reset` และ `{"requireRequestIds":true}` จากนั้นทุกคำขอไปยัง `events` และ `commands` ต้องมี `expectedRunId` จากผล reset และ `requestId` ใหม่ต่อการกดหนึ่งครั้ง ตัวอย่างคำสั่ง `{"expectedRunId":"<runId>","requestId":"h4-1","command":"fan.on"}`
- ส่งข้อมูลเดิมด้วย ID เดิมในรอบปัจจุบันเพื่ออ่านคำตอบเดิมโดยไม่ตัดสินหรือดำเนินการซ้ำ H4 ให้สร้าง ID ใหม่สำหรับข้อเสนอครั้งที่สอง ใช้ ID ร่วมกันทั้งเหตุการณ์และคำสั่งในรอบเดียวกัน
- ตรวจรหัสก่อนแก้บ้านและบันทึกประวัติภายในล็อกเดียวกัน รอบเก่าหรือ ID เดิมกับข้อมูลต่างกันคืน HTTP 409 ส่งรหัสไม่ครบหรือว่างคืน 400 ผู้เรียก v1 เดิมยังเริ่มรอบด้วย `{}` และละทั้งคู่ได้ แต่คำขอที่ละรหัสป้องกันการข้ามรอบไม่ได้ จึงใช้เฉพาะการทดสอบความเข้ากันได้
- เมื่อ Core อนุญาต ระบบเก็บ `nextState` เดิมเป็น `predictedState` ตัวจำลองทำเฉพาะคำสั่งที่ได้รับและอ่านค่า `observedState` กลับ เก็บ `execution` เป็น `applied` หรือ `predictionMismatch` หากต่างกันให้คงผล allow เดิมพร้อม HTTP 500 เก็บสถานะที่เกิดจริง หยุดรอบ (`halted: true`) และตอบ 409 สำหรับการเขียนใหม่จน reset เมื่อตัดสิน deny หรือ invalid จะบันทึก `skipped`
- ค่า `clocks.acRestMs` ที่ส่งให้ตัวตัดสินเริ่มนับเมื่อแอร์เปลี่ยนจากเปิดเป็นปิดจริงและล้างเมื่อเริ่มรอบใหม่ การทดสอบนี้ตรวจการส่งเวลา ยังไม่มีคำสั่ง `ac.on` ใน API

## การรับงาน

ชุดทดสอบ HTTP ใน Cargo ตรวจรีเซ็ต เวลา ลำดับ ประวัติรอบ และคำขอผิดรูปแบบ การตรวจคำสั่งใช้ Rust Core ตาม [สัญญาแผน v1.3](https://github.com/PavaritPramual/safeflow-studio/blob/f32a83abe1e5cb8bf481ca844f92b5fc26f8ed46/docs/core-contract.md)

## การเชื่อม Rust Core

`POST /api/v1/home/commands` รับ `{"command":"ac.off"}` หรือ `{"command":"fan.on"}` ฝั่ง Studio ส่งสถานะล่าสุด เวลา และตัวอ้างอิงรุ่นกฎให้ฟังก์ชันตัดสินแบบ synchronous ที่ส่งเข้าทาง `router_with_core` ใน `apps/api/src/lib.rs` ตัวจำลองใช้ผล allow แล้วบันทึกสถานะหลังคำสั่งภายในลำดับประมวลผลเดียวกับเหตุการณ์หน้าต่าง ผล allow และ deny คืน HTTP 200 ผล invalid คืน HTTP 500 คำขอผิดรูปแบบคืน HTTP 400

[router หลัก](../apps/api/src/lib.rs) เรียก [ตัวแปลงข้อมูล](../apps/api/src/core_adapter.rs) แล้วส่งคำขอให้ `automata_core::decide` โดยใช้ `smart-home` v1 และ `window-ac` v1 ทุกรอบ เซิร์ฟเวอร์เลือกโมเดลและกฎเอง ส่วน `router_with_core` ใช้ฉีดตัวตัดสินในเทสต์ เช่น ทดสอบกรณีตั้งค่าโมเดลไม่ถูกต้อง

ผลใน `commands` และ `runs` เก็บ `reasonCode` และ `reason` พร้อม `ruleId` และ `transitionId` เมื่อเกี่ยวข้อง `violatedRuleIds` สำหรับ allow และ deny ระบุกฎที่ผิดก่อนสั่ง จึงพบ `window-ac` ได้แม้ `ac.off` สำเร็จ ส่วน `reset` ในผล allow คือนาฬิกาที่ Core คาดว่าจะเริ่มนับใหม่ ตัวจำลองจับเวลาจากการปิดแอร์ที่เกิดขึ้นจริง หาก Core อนุญาตโดยไม่มีรหัส transition หรือผลทำนายไม่ครบตามโครงสร้างบ้าน API จะส่ง `INVALID_CORE_RESPONSE` และงดเรียกอุปกรณ์

## รันชุด HTTP เดียวกันบนสองเครื่อง

ใช้ PowerShell 7 จากรากของ branch ทดลอง แล้วรันคำสั่งนี้เมื่อ Rust API เปิดแล้ว

```powershell
./scripts/test-home-simulator-http.ps1 -BaseUrl http://127.0.0.1:3001
```

เปลี่ยน `-BaseUrl` ให้ชี้ไปยัง TypeScript ที่เปิดจาก commit `5414cda` เพื่อทดสอบสัญญาบ้านจำลองชุดเดียวกัน สคริปต์ตรวจสถานะจากการอ่านกลับ เวลาของเหตุการณ์ ลำดับ ประวัติรอบเดิม การส่งซ้ำ และ HTTP 400/404/409 แล้วคืน JSON เก็บเป็นหลักฐานได้ ให้ผู้รันบันทึก commit ของบริการ รุ่น Rust หรือ Node.js และรุ่น Docker คู่กับไฟล์ผลรัน

ใช้ [ชุดสถานการณ์ H1–H4 และ NEW-01/02](experiments/home-scenarios/README.md) ด้วย `pwsh -NoProfile -File ./scripts/test-home-scenarios.ps1` เพื่อเก็บหลักฐานจากชุดควบคุม ตัวกำกับจริงที่กำหนดเวลาคงที่ และไบนารี Rust ผ่าน HTTP สคริปต์ในฐาน TypeScript เดิมครอบคลุมเฉพาะ H1–H4

เมื่อ push ไปที่ `dev` หรือ `main` GitHub Actions จะตรวจ format, Cargo tests และ Clippy จาก lockfile จากนั้นเปิด Docker Compose แล้วรันสคริปต์ตรวจบ้านจำลอง ดู JSON ของรอบได้จาก log ขั้น Verify the simulator over HTTP ผล CI ใช้ยืนยันการรันบนเครื่องใหม่ ส่วนผลจากเครื่องผู้วิจัยทั้งสองคนให้บันทึกตามแผนทดลอง
