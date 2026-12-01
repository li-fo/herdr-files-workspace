# Markdown Preview 리뷰 메모 검토

## 목적

문서의 특정 표현을 선택하고 의견을 모아 현재 Space의 에이전트에 전달한다. Markdown 파일에 주석을 삽입하지 않는다.

## Orca에서 확인한 동작

Orca는 Markdown 메모에 파일 경로, 줄 범위, 선택 문구, 의견을 연결한다. 메모 카드를 본문 옆에 표시하고 여러 메모를 파일과 위치 순으로 묶어 보낸다. 사용자가 전송 대상을 선택한다.

- [메모와 발췌 처리](https://github.com/stablyai/orca/blob/978801c7f6051e6beb7f373a898cb7cf523054d8/src/renderer/src/lib/editor/markdown/review-notes/markdown-review-notes.ts)
- [메모 카드](https://github.com/stablyai/orca/blob/978801c7f6051e6beb7f373a898cb7cf523054d8/src/renderer/src/components/editor/rich-markdown/review/RichMarkdownReviewNoteLayer.tsx)
- [전송 대상 메뉴](https://github.com/stablyai/orca/blob/978801c7f6051e6beb7f373a898cb7cf523054d8/src/renderer/src/components/editor/review-note-delivery/NotesSendMenu.tsx)

## Herdr에서의 적용

Preview의 TextView는 선택한 Markdown 원문의 UTF-16 범위를 제공한다. highlight_range로 여러 범위를 표시할 수 있다. Source는 선택 범위를 제공하지만 같은 배경 강조 API가 없어 첫 구현은 Preview를 대상으로 한다. 구버전에서는 API 존재 여부를 확인한다.

1. 일반 문서 탭 또는 오른쪽 분할 창에서 한 Markdown 블록의 문구를 선택한다.
2. 문서 전체 위치로 변환하고 인용문과 주변 문맥을 기록한다. Mermaid 그림 내부와 블록 간 선택은 제외한다.
3. 파일 갱신 후 위치가 불확실하면 잘못 강조하지 않고 사용자에게 표시한다.
4. 수신자의 Space와 주소를 확인한다. 명시적으로 전송한 경우에만 hc send --if idle로 제출한다. 실패 시 메모를 유지한다.

## 확인할 사항

같은 문구의 반복, 한글과 이모지, 다이어그램 뒤 블록, 외부 수정, 원격 터미널 주소와 전송 실패를 점검한다. 실제 에이전트에 제출하는 동작은 사용자가 선택한 경우에만 실행한다.
