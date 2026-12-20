# The screens the preview scripts capture, and the Maestro flow that visits
# them (sourced by ios-shots.sh and android-shots.sh after config.sh).

# One document id from each collection the detail screens need, read from the
# preview emulator with the emulator's owner token (bypasses rules, local only).
first_id() {
  curl -s -H "Authorization: Bearer owner" \
    "http://127.0.0.1:$PREVIEW_FIRESTORE_PORT/v1/projects/$PREVIEW_PROJECT/databases/(default)/documents/$1?pageSize=1" |
    python3 -c 'import json,sys; d=json.load(sys.stdin).get("documents",[]); print(d[0]["name"].rsplit("/",1)[1] if d else "")'
}
SESSION=$(first_id sessions); SPEAKER=$(first_id speakers); SPONSOR=$(first_id sponsors)
ATTENDEE=$(first_id directory); POST=$(first_id communityPosts); EXHIBITOR=$(first_id exhibitorListings)
PAGE=$(first_id pages); PAGE="${PAGE#seed-page-}"
# QA_SESSION, POLL_SESSION and THREAD, written by scripts/src/preview-extra.ts.
QA_SESSION=""; POLL_SESSION=""; THREAD=""
[[ -f "$OUT_DIR/preview-ids.sh" ]] && source "$OUT_DIR/preview-ids.sh"

# Screen name, the link that opens it, and optionally how far to scroll before
# the shot (scroll, scroll2). Detail screens use the ids above. The People
# segments open by link, which also checks that ?segment= switches the segment
# on a People screen that is already mounted. Session Q&A and polls sit behind
# the session page's tabs, which ?section= selects.
ROUTES=(
  "home|kgc://home"
  "home-more|kgc://home|scroll"
  "home-grid|kgc://home|scroll2"
  "agenda|kgc://agenda"
  "agenda-session|kgc://agenda/$SESSION"
  "agenda-session-qa|kgc://agenda/$QA_SESSION?section=qa"
  "agenda-session-qa-more|kgc://agenda/$QA_SESSION?section=qa|scroll"
  "agenda-session-poll|kgc://agenda/$POLL_SESSION?section=poll"
  "people|kgc://people"
  "people-attendee|kgc://people/$ATTENDEE"
  "people-speakers|kgc://people?segment=speakers"
  "people-speaker|kgc://people/speaker/$SPEAKER"
  "people-sponsors|kgc://people?segment=sponsors"
  "people-sponsor|kgc://people/sponsor/$SPONSOR"
  "people-exhibitors|kgc://people?segment=exhibitors"
  "people-exhibitor|kgc://people/exhibitor/$EXHIBITOR"
  "community|kgc://community"
  "community-post|kgc://community/$POST"
  "community-announcements|kgc://community/announcements"
  "messages|kgc://messages"
  "messages-thread|kgc://messages/$THREAD"
  "home-qa|kgc://home/session-feature?feature=qa"
  "home-polls|kgc://home/session-feature?feature=polls"
  "home-watch|kgc://home/watch"
  "home-surveys|kgc://home/surveys"
  "home-survey|kgc://home/survey/seed-survey-keynote"
  "home-documents|kgc://home/documents"
  "home-logistics|kgc://home/logistics"
  "home-hotels|kgc://home/hotels"
  "home-page|kgc://home/page/$PAGE"
  "me|kgc://me"
  "me-more|kgc://me|scroll2"
  "me-badge|kgc://me/badge"
  "me-schedule|kgc://me/schedule"
  "me-profile|kgc://me/profile"
  "me-certificates|kgc://me/certificates"
  "me-delete-account|kgc://me/delete-account"
)

# One Maestro flow that opens every route and screenshots it. The links go
# through Maestro rather than `simctl openurl` / `adb`: iOS 27 asks
# "Open in “KGC”?" before following a custom-scheme link, and Maestro answers
# it. One flow keeps it to a single Maestro start (about 10 s each).
write_route_flow() {
  local flow="$1" i=1 route screen url extra
  printf 'appId: %s\n---\n' "$BUNDLE_ID" > "$flow"
  for route in "${ROUTES[@]}"; do
    IFS='|' read -r screen url extra <<< "$route"
    printf -- '- openLink: "%s"\n- tapOn:\n    text: "Open"\n    optional: true\n- waitForAnimationToEnd:\n    timeout: %s\n' \
      "$url" "${SETTLE_MS:-6000}" >> "$flow"
    case "$extra" in
      scroll) printf -- '- scroll\n- waitForAnimationToEnd\n' >> "$flow" ;;
      scroll2) printf -- '- scroll\n- scroll\n- waitForAnimationToEnd\n' >> "$flow" ;;
    esac
    printf -- '- takeScreenshot: "%02d-%s"\n' "$i" "$screen" >> "$flow"
    i=$((i + 1))
  done
}
