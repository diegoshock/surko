// OpenSubsonic songLyrics v1 exposes line timing in milliseconds. Only
// local lyrics are read here. Web preferences never opt a remote client online.
use serde_json::{Value, json};

fn millis(stamp: &str) -> Option<u32> {
    let (minutes, rest) = stamp.split_once(':')?;
    let (seconds, fraction) = rest.split_once(['.', ':']).unwrap_or((rest, ""));
    if seconds.len() != 2 || !fraction.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let seconds = seconds.parse::<u32>().ok().filter(|n| *n < 60)?;
    let mut digits = fraction
        .bytes()
        .map(|b| u32::from(b - b'0'))
        .chain(std::iter::repeat(0));
    let ms = digits.next()? * 100 + digits.next()? * 10 + digits.next()?;
    minutes
        .parse::<u32>()
        .ok()?
        .checked_mul(60_000)?
        .checked_add(seconds * 1000 + ms)
}

fn without_word_marks(text: &str) -> String {
    let mut out = String::new();
    for segment in text.split_inclusive('>') {
        if let Some((words, mark)) = segment.strip_suffix('>').and_then(|s| s.rsplit_once('<'))
            && millis(mark).is_some()
        {
            out.push_str(words);
        } else {
            out.push_str(segment);
        }
    }
    out
}

pub fn structured(text: &str) -> Value {
    let mut offset = 0;
    let mut timed = Vec::new();
    let mut plain = Vec::new();
    // Multiple time tags can repeat the same long verse. Limit the expanded output too.
    let mut remaining = 256 * 1024;
    for raw in text.trim_start_matches('\u{feff}').lines() {
        let mut words = raw.trim();
        let mut times = Vec::new();
        while let Some((tag, rest)) = words.strip_prefix('[').and_then(|s| s.split_once(']')) {
            if let Some(at) = millis(tag) {
                times.push(at);
            } else if let Some((key, val)) = tag.split_once(':') {
                if key.eq_ignore_ascii_case("offset") {
                    offset = val.trim().parse::<i32>().unwrap_or_default();
                }
            } else {
                break;
            }
            words = rest.trim_start();
        }
        if words.is_empty() {
            continue;
        }
        if times.is_empty() {
            if plain.len() < 1500 {
                plain.push(json!({"value":words}));
            }
            continue;
        }
        let verse = without_word_marks(words);
        for time in times {
            if timed.len() >= 1500 || verse.len() > remaining {
                break;
            }
            remaining -= verse.len();
            timed.push((time, json!({"start":time,"value":verse})));
        }
    }
    let entries = if !timed.is_empty() {
        timed.sort_by_key(|(ms, _)| *ms);
        let lines = timed.into_iter().map(|(_, line)| line).collect::<Vec<_>>();
        vec![json!({"lang":"und","synced":true,"offset":offset,"line":lines})]
    } else if !plain.is_empty() {
        vec![json!({"lang":"und","synced":false,"line":plain})]
    } else {
        vec![]
    };
    json!({"lyricsList":{"structuredLyrics":entries}})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeat_and_offset() {
        let result = structured(
            "\u{feff}[offset:-120]\n[ar:Test]\n[00:03:1][00:01.025]<00:01.025>Sol & <00:02.08>mar",
        );
        let item = &result["lyricsList"]["structuredLyrics"][0];
        assert_eq!(item["offset"], -120);
        assert_eq!(
            item["line"],
            json!([{"start":1025,"value":"Sol & mar"},{"start":3100,"value":"Sol & mar"}])
        );
        assert_eq!(
            structured("[ar:Test]")["lyricsList"]["structuredLyrics"],
            json!([])
        );
        assert_eq!(
            structured("A < B")["lyricsList"]["structuredLyrics"][0]["synced"],
            false
        );
    }
}
