#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>

// AppKit callbacks run on the main thread. GPUI consumes actions on its next
// tick.
enum { KPShow = 1, KPLock, KPNew, KPFavorites };
static int pending;
static NSInteger copied = -1;
static NSStatusItem *status;
static EventHotKeyRef hotKey;

static NSPasteboard *clipboard(void) {
#ifdef KITPASS_PASTEBOARD_TEST
  static NSPasteboard *test;
  if (!test)
    test = [NSPasteboard pasteboardWithUniqueName];
  return test;
#else
  return NSPasteboard.generalPasteboard;
#endif
}

void kp_clear(void) {
  if (copied >= 0 && clipboard().changeCount == copied)
    [clipboard() clearContents];
  copied = -1;
}

void kp_copy(const uint8_t *bytes, size_t size) {
  NSPasteboard *board = clipboard();
  NSString *value = [[NSString alloc] initWithBytes:bytes
                                             length:size
                                           encoding:NSUTF8StringEncoding];
  NSPasteboardItem *item = [NSPasteboardItem new];
  [item setString:value forType:NSPasteboardTypeString];
  [item setString:@"" forType:@"org.nspasteboard.ConcealedType"];
  [item setString:@"" forType:@"org.nspasteboard.TransientType"];
  [board prepareForNewContentsWithOptions:NSPasteboardContentsCurrentHostOnly];
  if (![board writeObjects:@[ item ]])
    return;
  NSInteger version = copied = board.changeCount;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC),
                 dispatch_get_main_queue(), ^{
                   if (copied == version)
                     kp_clear();
                 });
}

static void lockVault(void) {
  kp_clear();
  pending = KPLock;
}

static OSStatus showVault(EventHandlerCallRef handler, EventRef event,
                          void *data) {
  EventHotKeyID key;
  if (GetEventParameter(event, kEventParamDirectObject, typeEventHotKeyID, NULL,
                        sizeof(key), NULL, &key) != noErr ||
      key.signature != 'KPas' || key.id != 1)
    return eventNotHandledErr;
  if (pending != KPLock)
    pending = KPShow;
  return noErr;
}

@interface KitpassMenu : NSObject
@end
@implementation KitpassMenu
- (void)choose:(NSMenuItem *)item {
  if (item.tag == KPLock)
    lockVault();
  else if (pending != KPLock)
    pending = (int)item.tag;
}
@end

static KitpassMenu *menuTarget;
void kp_install(void) {
  if (status)
    return;
  menuTarget = [KitpassMenu new];
  status = [NSStatusBar.systemStatusBar
      statusItemWithLength:NSVariableStatusItemLength];
  status.button.image = [NSImage imageWithSystemSymbolName:@"key.fill"
                                  accessibilityDescription:@"Kitpass"];
  status.button.toolTip = @"Kitpass";
  NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Kitpass"];
  EventTypeSpec type = {kEventClassKeyboard, kEventHotKeyPressed};
  InstallApplicationEventHandler(showVault, 1, &type, NULL, NULL);
  EventHotKeyID key = {'KPas', 1};
  BOOL registered =
      RegisterEventHotKey(kVK_ANSI_K, cmdKey | controlKey | optionKey, key,
                          GetApplicationEventTarget(), 0, &hotKey) == noErr;
  NSArray *names = @[
    registered ? @"Find login    ⌃⌥⌘K" : @"Find login", @"Lock vault",
    @"New login", @"Favorites"
  ];
  for (NSUInteger i = 0; i < names.count; i++) {
    NSMenuItem *item = [menu addItemWithTitle:names[i]
                                       action:@selector(choose:)
                                keyEquivalent:@""];
    item.target = menuTarget;
    item.tag = i + 1;
  }
  [menu addItem:NSMenuItem.separatorItem];
  [menu addItemWithTitle:@"Quit Kitpass"
                  action:@selector(terminate:)
           keyEquivalent:@"q"];
  status.menu = menu;
  NSNotificationCenter *workspace =
      NSWorkspace.sharedWorkspace.notificationCenter;
  for (NSString *name in @[
         NSWorkspaceWillSleepNotification,
         NSWorkspaceScreensDidSleepNotification,
         NSWorkspaceSessionDidResignActiveNotification
       ]) {
    [workspace addObserverForName:name
                           object:nil
                            queue:NSOperationQueue.mainQueue
                       usingBlock:^(NSNotification *notification) {
                         lockVault();
                       }];
  }
  [NSDistributedNotificationCenter.defaultCenter
      addObserverForName:@"com.apple.screenIsLocked"
                  object:nil
                   queue:NSOperationQueue.mainQueue
              usingBlock:^(NSNotification *notification) {
                lockVault();
              }];
  [NSNotificationCenter.defaultCenter
      addObserverForName:NSApplicationWillTerminateNotification
                  object:nil
                   queue:NSOperationQueue.mainQueue
              usingBlock:^(NSNotification *notification) {
                kp_clear();
              }];
}
int kp_action(void) {
  int action = pending;
  pending = 0;
  return action;
}
