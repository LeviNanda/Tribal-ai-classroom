"""Small language helpers shared by retrieval, questions and evaluation."""
import re, unicodedata

STOP = set("""ଏବଂ ଓ ଏହି ସେହି ଏହା ସେ ଆମ ଆମେ ତୁମ ତୁମେ ମୋ ମୁଁ କି କିଏ କ'ଣ କଣ କେଉଁ କେମିତି କିପରି କାହିଁକି କେତେ ଅଛି ଅଛନ୍ତି ଥାଏ ହୁଏ
ପାଇଁ ସହ ରେ ରୁ ଏକ ଗୋଟିଏ ଅନେକ ବିଭିନ୍ନ କରି କରିବା କରନ୍ତି ବୋଲି ମଧ୍ୟ ମଧ୍ଯ ବହୁତ the a an is are was of to in on and or what who why how which when
where does do did it this that with for से है और क्या कौन क्यों कैसे में का की के""".split())

def norm(s):
    s = unicodedata.normalize("NFC", s).replace("\u200c", "").replace("\u200d", "").lower()
    s = s.replace("\u0b2f\u0b3c", "\u0b5f")
    return " ".join(re.sub(r"[।|.,;:!?\"'“”‘’()\[\]\-–]", " ", s).split())

def words(s):
    return [w for w in norm(s).split() if w not in STOP and len(w) > 1]

def sentences(s):
    out = [x.strip(" •*-") for x in re.split(r"(?<=[।?!|])\s+|(?<=[.])\s+(?=[A-Z])", s)]
    return [x for x in out if 8 <= len(x) <= 400]

def same_stem(a, b):
    """Indic words take suffixes, so compare a shared prefix."""
    n = min(len(a), len(b))
    return a == b or (n >= 3 and a[:max(3, n - 2)] == b[:max(3, n - 2)])
