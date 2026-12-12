#define KITPASS_PASTEBOARD_TEST
#import "../src/mac.m"

int main(void) {
  @autoreleasepool {
    const uint8_t value[] = "sample";
    kp_copy(value, 6);
    assert(
        [[clipboard() stringForType:NSPasteboardTypeString] isEqual:@"sample"]);
    assert(
        [clipboard().types containsObject:@"org.nspasteboard.ConcealedType"]);
    assert(
        [clipboard().types containsObject:@"org.nspasteboard.TransientType"]);
    [clipboard() clearContents];
    [clipboard() setString:@"new copy" forType:NSPasteboardTypeString];
    kp_clear();
    assert([[clipboard() stringForType:NSPasteboardTypeString]
        isEqual:@"new copy"]);
    kp_copy(value, 6);
    lockVault();
    assert(kp_action() == KPLock);
    assert(kp_action() == 0);
    assert([clipboard() stringForType:NSPasteboardTypeString] == nil);
    [clipboard() releaseGlobally];
  }
}
