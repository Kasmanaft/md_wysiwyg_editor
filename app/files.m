// Questions about files, their menus, and files that come from Finder or the clipboard. The Mac asks
// the questions here, organize.js decides what to do, and Blood changes the files.
#import "web_view.h"
#import <ImageIO/ImageIO.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <objc/runtime.h>
#include <sys/clonefile.h>
#include <unistd.h>

// Written in Blood, in main.blood. Writes a pasted picture and puts its path into `into`.
extern uint64_t app_add_picture(const uint8_t *name, size_t name_len, const uint8_t *data, size_t data_len, uint8_t *into, size_t cap);

static NSData *PNG(NSData *any) {
    CGImageSourceRef from = any ? CGImageSourceCreateWithData((__bridge CFDataRef)any, NULL) : NULL;
    if (!from) return nil;
    if ([(__bridge NSString *)CGImageSourceGetType(from) isEqualToString:UTTypePNG.identifier]) { CFRelease(from); return any; }
    CGImageRef image = CGImageSourceCreateImageAtIndex(from, 0, NULL);
    CFRelease(from);
    if (!image) return nil;
    NSData *png = [[[NSBitmapImageRep alloc] initWithCGImage:image] representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    CGImageRelease(image);
    return png;
}

/// Writes a picture that only exists on the clipboard, because a Markdown file can only name a file.
static NSString *AddPicture(NSData *png) {
    if (!png.length) return nil;
    NSDateFormatter *f = [NSDateFormatter new];
    f.locale = [NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
    f.dateFormat = @"yyyy-MM-dd 'at' HH.mm.ss";
    NSData *name = [[@"Pasted " stringByAppendingString:[f stringFromDate:NSDate.date]] dataUsingEncoding:NSUTF8StringEncoding];
    uint8_t into[4096];
    uint64_t n = app_add_picture(name.bytes, name.length, png.bytes, png.length, into, sizeof into);
    return n ? [[NSString alloc] initWithBytes:into length:n encoding:NSUTF8StringEncoding] : nil;
}

static NSString *Trimmed(NSString *s) { return [s stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]; }

/// A name that is also a good file name.
static BOOL GoodName(NSString *s) {
    s = Trimmed(s);
    return s.length && ![s hasPrefix:@"."] && [s rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"/:\n"]].location == NSNotFound;
}

/// Blood owns the app's delegate, which knows nothing about files, so it gets this method too.
static void OpenURLs(id self, SEL _cmd, NSApplication *app, NSArray<NSURL *> *urls) {
    NSMutableArray *paths = [NSMutableArray array];
    for (NSURL *url in urls) if (url.fileURL) [paths addObject:url.path];
    [g_page openPaths:paths];
}
static BOOL Reopen(id self, SEL _cmd, NSApplication *app, BOOL visible) {
    [g_page.web.window makeKeyAndOrderFront:nil];
    return NO;
}
void TakeFilesFromFinder(void) {
    Class owner = NSClassFromString(@"UiAppDelegate");
    if (!owner) { fprintf(stderr, "Finder can't open files with this app\n"); return; }
    class_addMethod(owner, @selector(application:openURLs:), (IMP)OpenURLs, "v@:@@");
    class_addMethod(owner, @selector(applicationShouldHandleReopen:hasVisibleWindows:), (IMP)Reopen, "B@:@B");
}

@implementation Page (Files)

/// A standard Mac dialog. "name" adds a field for a name. The answer is null after Cancel. With
/// "free", the text can be anything, also nothing.
- (void)ask:(NSDictionary *)q in:(NSWindow *)window reply:(Reply)reply {
    if (Testing()) {
        NSString *text = [@[ q[@"title"], q[@"info"] ?: @"" ] componentsJoinedByString:@" "];
        if (!q[@"ok"]) {
            printf("message: %s\n", text.UTF8String);
            reply(nil, nil);
            return;
        }
        NSString *answer = PreparedAnswer(text);
        if (answer) {
            reply([answer isEqualToString:@"cancel"] ? nil : @{ @"name": answer }, nil);
            return;
        }
    }
    NSAlert *alert = [NSAlert new];
    alert.messageText = q[@"title"];
    alert.informativeText = q[@"info"] ?: @"";
    NSButton *ok = [alert addButtonWithTitle:q[@"ok"] ?: @"OK"];
    if (q[@"ok"]) [alert addButtonWithTitle:@"Cancel"];
    NSTextField *name;
    id watch;
    if (q[@"name"]) {
        name = [NSTextField textFieldWithString:q[@"name"]];
        name.accessibilityLabel = @"Name";
        name.frame = NSMakeRect(0, 0, 230, name.fittingSize.height);
        alert.accessoryView = name;
        alert.window.initialFirstResponder = name;
        // Return in the field presses the button.
        name.target = ok;
        name.action = @selector(performClick:);
        ((NSTextFieldCell *)name.cell).sendsActionOnEndEditing = NO;
        BOOL (^good)(void) = ^BOOL { return [q[@"free"] boolValue] || GoodName(name.stringValue); };
        ok.enabled = good();
        watch = [NSNotificationCenter.defaultCenter addObserverForName:NSControlTextDidChangeNotification object:name queue:nil usingBlock:^(NSNotification *n) { ok.enabled = good(); }];
    }
    [alert beginSheetModalForWindow:window completionHandler:^(NSModalResponse r) {
        if (watch) [NSNotificationCenter.defaultCenter removeObserver:watch];
        [self takeKeysBack];
        reply(r == NSAlertFirstButtonReturn ? @{ @"name": Trimmed(name.stringValue ?: @"") } : nil, nil);
    }];
}

/// After a dialog closes, the keys go back to the page. macOS doesn't do that by itself here.
- (void)takeKeysBack {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (self.web.window.attachedSheet || (NSApp.keyWindow && NSApp.keyWindow != self.web.window)) return;
        [self.web.window makeKeyWindow];
        [self.web.window makeFirstResponder:self.web];
    });
}

/// Deleting always means the Trash, and only Markdown files can be deleted. Returns why it failed, or nil.
- (NSString *)trash:(NSString *)path {
    if (!IsMarkdown(path)) return @"Only Markdown files can be deleted.";
    NSURL *file = [NSURL fileURLWithPath:path], *there;
    NSError *error;
    NSString *test = NSProcessInfo.processInfo.environment[@"MD_TRASH"];
    if (Testing() && !test) return @"This test has no Trash.";
    BOOL ok;
    if (test) ok = [NSFileManager.defaultManager moveItemAtURL:file toURL:[[NSURL fileURLWithPath:test] URLByAppendingPathComponent:file.lastPathComponent] error:&error];
    else {
        // If Documents is in iCloud Drive, macOS 27 refuses the Trash until the app has cloned a file
        // there, although the app may use the folder. Saving does that, but reading doesn't. The tests
        // can't notice this, because their folder isn't in Documents.
        NSString *clone = [NSTemporaryDirectory() stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
        if (clonefile(file.fileSystemRepresentation, clone.fileSystemRepresentation, 0) == 0) unlink(clone.fileSystemRepresentation);
        ok = [NSFileManager.defaultManager trashItemAtURL:file resultingItemURL:&there error:&error];
    }
    if (!ok) return error.localizedDescription ?: @"";
    ForgetMarks(path);
    [self filesChanged];
    return nil;
}

/// The files that were dropped or pasted. They stay where they are. Only a picture without a file, such
/// as a screenshot on the clipboard, is written into the notes folder.
- (NSArray<NSString *> *)takeFilesFrom:(NSPasteboard *)board {
    NSMutableArray *paths = [NSMutableArray array];
    for (NSURL *url in [board readObjectsForClasses:@[ NSURL.class ] options:@{ NSPasteboardURLReadingFileURLsOnlyKey: @YES }]) [paths addObject:url.filePathURL.path];
    if (!paths.count) {
        NSString *path = AddPicture(PNG([board dataForType:NSPasteboardTypePNG] ?: [board dataForType:NSPasteboardTypeTIFF]));
        if (path) [paths addObject:path];
    }
    if (!paths.count) NSBeep();
    return paths;
}

/// Opens Markdown files from anywhere. The last one is shown, and the others are in the sidebar.
- (void)openPaths:(NSArray<NSString *> *)paths {
    for (NSString *path in paths) {
        if (!IsMarkdown(path)) continue;
        if (!self.ready) { [self.waiting addObject:path]; continue; }
        [self run:@"md.open(path)" with:path in:self.web];
        [self.web.window makeKeyAndOrderFront:nil];
    }
}

#pragma mark Commands

- (void)newFile:(id)s {
    [self.web.window makeKeyAndOrderFront:nil];
    [self.web.window makeFirstResponder:self.web];
    [self run:@"md.newFile()" with:@"" in:self.web];
}
- (void)renameFile:(id)s { [self run:@"md.rename(path)" with:self.path in:self.web]; }
- (void)trashFile:(id)s { [self run:@"md.trash(path)" with:self.path in:self.web]; }
- (void)moveFile:(NSMenuItem *)s {
    [self.web callAsyncJavaScript:@"md.moveTo(path, group)" arguments:@{ @"path": self.path, @"group": s.representedObject ?: NSNull.null } inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}

/// Adds the mark of the command to a file, or removes it.
- (void)markFile:(NSMenuItem *)s {
    NSString *path = self.path, *mark = s.representedObject;
    if (!path) return;
    SetMark(path, mark, !HasMark(path, mark));
    [self filesChanged];
}

- (void)openPanel:(id)s {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.allowedContentTypes = @[ [UTType typeWithFilenameExtension:@"md"], [UTType typeWithFilenameExtension:@"markdown"] ];
    panel.allowsMultipleSelection = YES;
    [panel beginSheetModalForWindow:self.web.window completionHandler:^(NSModalResponse r) {
        [self takeKeysBack];
        if (r == NSModalResponseOK) [self openPaths:[panel.URLs valueForKey:@"path"]];
    }];
}

- (void)chooseNotes:(id)s {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.canChooseDirectories = panel.canCreateDirectories = YES;
    panel.canChooseFiles = NO;
    panel.prompt = @"Use This Folder";
    panel.message = @"New files go into this folder, and all Markdown files in it are in the sidebar.";
    panel.directoryURL = [NSURL fileURLWithPath:NotesFolder()];
    [panel beginSheetModalForWindow:self.web.window completionHandler:^(NSModalResponse r) {
        [self takeKeysBack];
        if (r != NSModalResponseOK) return;
        SetNotesFolder(panel.URL.path);
        web_watch();
        self.folderChanged = YES;
        [self tell];
        [self run:@"md.placesChanged()" with:@"" in:self.web];
        if (self.scratch) [self run:@"md.placesChanged()" with:@"" in:self.scratch];
    }];
}

- (NSMenuItem *)moveItem {
    NSMenuItem *move = [[NSMenuItem alloc] initWithTitle:@"Move To" action:@selector(moveFile:) keyEquivalent:@""];
    move.target = self;
    move.submenu = [[NSMenu alloc] initWithTitle:@"Move To"];
    move.submenu.delegate = self;
    return move;
}

/// The folders inside the notes folder, for "Move To".
- (void)menuNeedsUpdate:(NSMenu *)menu {
    [menu removeAllItems];
    NSString *folder = self.path.stringByDeletingLastPathComponent;
    void (^add)(NSString *, NSString *, BOOL) = ^(NSString *title, NSString *group, BOOL here) {
        NSMenuItem *i = [menu addItemWithTitle:title action:here ? nil : @selector(moveFile:) keyEquivalent:@""];
        i.representedObject = group;
        i.target = self;
        i.state = here;
    };
    add(@"Notes", @"", [folder isEqualToString:NotesFolder()]);
    for (NSString *group in self.groups) add(group, group, [folder isEqualToString:[NotesFolder() stringByAppendingPathComponent:group]]);
    [menu addItem:NSMenuItem.separatorItem];
    add(@"New Folder…", nil, NO);
}

/// The commands for one file, for a context menu.
- (void)addFileCommands:(NSMenu *)menu {
    NSString *path = self.path;
    BOOL page = IsMarkdown(path);
    NSMenuItem *(^add)(NSString *, SEL) = ^(NSString *title, SEL action) {
        NSMenuItem *i = [menu addItemWithTitle:title action:action keyEquivalent:@""];
        i.target = self;
        return i;
    };
    if (page) add(@"Open", @selector(openFile:));
    else add(@"Quick Look", @selector(quickLook:));
    if (self.picturePointed) add(@"Edit Caption…", @selector(editCaption:));
    [menu addItem:NSMenuItem.separatorItem];
    if (page) {
        add(HasMark(path, @"F") ? @"Remove from Favourites" : @"Add to Favourites", @selector(markFile:)).representedObject = @"F";
        add(HasMark(path, @"A") ? @"Unarchive" : @"Archive", @selector(markFile:)).representedObject = @"A";
        [menu addItem:NSMenuItem.separatorItem];
        add(@"Rename…", @selector(renameFile:));
        [menu addItem:self.moveItem];
        [menu addItem:NSMenuItem.separatorItem];
        add(@"Copy Whole File", @selector(copyFile:));
    }
    add(@"Copy Path", @selector(copyPath:));
    add(@"Show in Finder", @selector(showInFinder:));
    [menu addItem:NSMenuItem.separatorItem];
    if (page) add(@"Move to Trash", @selector(trashFile:));
    TidyMenu(menu);
}

/// The context menu for a file in the sidebar.
- (void)showMenu {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@""];
    [self addFileCommands:menu];
    if (Testing()) { RememberMenu(menu); return; }
    dispatch_async(dispatch_get_main_queue(), ^{
        [menu popUpMenuPositioningItem:nil atLocation:NSEvent.mouseLocation inView:nil];
        dispatch_async(dispatch_get_main_queue(), ^{ self.pointed = nil; });
    });
}
@end
