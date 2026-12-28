// The page: a web view inside Blood's window. It has no direct file access: every file it shows and
// every save goes through Blood, which only knows Markdown files and pictures.
#import "web_view.h"
#import <CoreServices/CoreServices.h>
#import <ImageIO/ImageIO.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#include <fcntl.h>
#include <stdint.h>
#include <unistd.h>

// From Blood's `ui` package.
extern void *blood_mac_nswindow(uint64_t host);

// Written in Blood, in main.blood.
extern void app_request(const uint8_t *path, size_t path_len, uint64_t task);
extern int32_t app_write(int32_t how, const uint8_t *path, size_t path_len, const uint8_t *opened, size_t opened_len, const uint8_t *text, size_t text_len);

static NSString *Str(const uint8_t *p, size_t n) {
    return [[NSString alloc] initWithBytes:p length:n encoding:NSUTF8StringEncoding] ?: @"";
}

Page *g_page;

void CopyText(NSString *text) {
    [NSPasteboard.generalPasteboard clearContents];
    [NSPasteboard.generalPasteboard setString:text forType:NSPasteboardTypeString];
    if (Testing()) printf("copied %lu characters\n", (unsigned long)text.length);
}

BOOL IsMarkdown(NSString *path) { return path.absolutePath && [@[ @"md", @"markdown" ] containsObject:path.pathExtension.lowercaseString]; }
BOOL IsPicture(NSString *path) { return path.absolutePath && [@[ @"png", @"jpg", @"jpeg", @"gif", @"webp", @"heic", @"tif", @"tiff", @"bmp", @"avif", @"svg" ] containsObject:path.pathExtension.lowercaseString]; }

void TidyMenu(NSMenu *menu) {
    for (NSInteger i = menu.numberOfItems - 1; i >= 0; i--)
        if ([menu itemAtIndex:i].separatorItem && (i == 0 || i == menu.numberOfItems - 1 || [menu itemAtIndex:i - 1].separatorItem)) [menu removeItemAtIndex:i];
}

/// Name, command and shortcut, for the Format menu and the context menu.
static NSArray<NSArray *> *ParagraphStyles(void) {
    NSNumber *option = @(NSEventModifierFlagOption);
    return @[ @[ @"Heading 1", @"h1", @"1", option ], @[ @"Heading 2", @"h2", @"2", option ], @[ @"Heading 3", @"h3", @"3", option ], @[ @"Heading 4", @"h4", @"4", option ], @[ @"Body", @"body", @"0", option ] ];
}

@implementation PageView

/// The scratch window is used beside other apps, so its buttons work with the first click.
- (BOOL)acceptsFirstMouse:(NSEvent *)e { return self == g_page.scratch || [super acceptsFirstMouse:e]; }
- (BOOL)acceptsPreviewPanelControl:(QLPreviewPanel *)p { return YES; }
- (void)beginPreviewPanelControl:(QLPreviewPanel *)p { p.dataSource = g_page; p.delegate = g_page; }
- (void)endPreviewPanelControl:(QLPreviewPanel *)p {
    p.dataSource = nil;
    p.delegate = nil;
    [g_page takeKeysBack];
}

// A file gets the same commands as in the menu bar. Everywhere else, only the text commands stay.
- (void)willOpenMenu:(NSMenu *)menu withEvent:(NSEvent *)e {
    [super willOpenMenu:menu withEvent:e];
    // The commands act on the window in front.
    if (!self.window.keyWindow) [self.window makeKeyWindow];
    if (g_page.pointed) {
        [menu removeAllItems];
        [g_page addFileCommands:menu];
    } else {
        for (NSMenuItem *i in menu.itemArray.copy) {
            for (NSString *no in @[ @"Reload", @"GoBack", @"GoForward", @"NewWindow", @"Download", @"OpenLink", @"CopyImage", @"CopyLink", @"Font", @"Paragraph Direction", @"Selection Direction" ])
                // The last three would change how text looks in ways Markdown can't store. They have no identifier.
                if ([i.identifier containsString:no] || [i.title isEqualToString:no]) { [menu removeItem:i]; break; }
        }
        if (g_page.canStyle) {
            [menu addItem:NSMenuItem.separatorItem];
            NSMenu *styles = [[NSMenu alloc] initWithTitle:@"Paragraph Style"];
            for (NSArray *i in ParagraphStyles()) [g_page addFormat:i to:styles];
            [menu addItemWithTitle:@"Paragraph Style" action:nil keyEquivalent:@""].submenu = styles;
        }
        if (g_page.inTable) {
            [menu addItem:NSMenuItem.separatorItem];
            [g_page addTableCommands:menu];
        }
    }
    TidyMenu(menu);
    if (Testing()) {
        RememberMenu(menu);
        dispatch_async(dispatch_get_main_queue(), ^{ [menu cancelTrackingWithoutAnimation]; });
    }
}

- (void)didCloseMenu:(NSMenu *)menu withEvent:(NSEvent *)e {
    [super didCloseMenu:menu withEvent:e];
    // The chosen command runs after the menu closes.
    dispatch_async(dispatch_get_main_queue(), ^{ g_page.pointed = nil; });
}
@end

@implementation Page

// Wakes Blood's window loop, which then calls web_news.
- (void)tell { (void)write(self.wake, "!", 1); }

- (void)observeValueForKeyPath:(NSString *)k ofObject:(id)o change:(NSDictionary *)c context:(void *)x { [self tell]; }

/// What the main page shows: the full path of a file, "files:" or "search:".
- (NSString *)place { return [NSURLComponents componentsWithURL:self.web.URL ?: [NSURL URLWithString:@"about:blank"] resolvingAgainstBaseURL:NO].fragment ?: @""; }
- (NSString *)path { return (self.pointed ?: self.picked)[@"path"]; }
- (PageView *)front { return self.panel.keyWindow ? self.scratch : self.web; }

- (void)run:(NSString *)js with:(NSString *)path { [self run:js with:path in:self.front]; }
- (void)run:(NSString *)js with:(NSString *)path in:(PageView *)web {
    [web callAsyncJavaScript:js arguments:@{ @"path": path ?: @"" } inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}

- (void)filesChanged {
    self.folderChanged = YES;
    [self tell];
    [self run:@"md.changed()" with:@"" in:self.web];
    web_watch();
}

#pragma mark Files for the page

- (void)webView:(WKWebView *)w startURLSchemeTask:(id<WKURLSchemeTask>)t {
    uint64_t id = self.nextTask++;
    self.tasks[@(id)] = t;
    NSData *path = [t.request.URL.path dataUsingEncoding:NSUTF8StringEncoding];
    app_request(path.bytes, path.length, id);
}

- (void)webView:(WKWebView *)w stopURLSchemeTask:(id<WKURLSchemeTask>)t {
    for (NSNumber *key in self.tasks.allKeys) if (self.tasks[key] == t) [self.tasks removeObjectForKey:key];
}

- (void)answer:(uint64_t)task type:(NSString *)type data:(NSData *)data status:(NSInteger)status {
    id<WKURLSchemeTask> t = self.tasks[@(task)];
    if (!t) return;
    [self.tasks removeObjectForKey:@(task)];
    // Pictures can come from the web, but nothing in a file can run.
    NSString *policy = @"default-src 'none'; script-src mdeditor:; style-src mdeditor: 'unsafe-inline'; img-src mdeditor: https: data:; connect-src mdeditor:";
    NSDictionary *headers = @{ @"Content-Type": type, @"Content-Length": @(data.length).stringValue, @"Cache-Control": @"no-store", @"Content-Security-Policy": policy };
    [t didReceiveResponse:[[NSHTTPURLResponse alloc] initWithURL:t.request.URL statusCode:status HTTPVersion:@"HTTP/1.1" headerFields:headers]];
    [t didReceiveData:data];
    [t didFinish];
}

#pragma mark Messages from the page

- (void)userContentController:(WKUserContentController *)u didReceiveScriptMessage:(WKScriptMessage *)m replyHandler:(void (^)(id, NSString *))reply {
    if (!m.frameInfo.isMainFrame || ![m.body isKindOfClass:NSDictionary.class]) { reply(nil, @"refused"); return; }
    NSDictionary *b = m.body;
    if ([m.name isEqualToString:@"write"]) {
        NSNumber *how = @{ @"save": @0, @"create": @1, @"aside": @2, @"move": @3 }[b[@"how"] ?: @""];
        NSData *path = [b[@"path"] dataUsingEncoding:NSUTF8StringEncoding];
        NSData *opened = [b[@"opened"] ?: @"" dataUsingEncoding:NSUTF8StringEncoding];
        NSData *text = [b[@"text"] dataUsingEncoding:NSUTF8StringEncoding];
        if (!how || !path || !opened || !text) { reply(nil, @"bad message"); return; }
        int32_t result = app_write(how.intValue, path.bytes, path.length, opened.bytes, opened.length, text.bytes, text.length);
        if (how.intValue == 3 && (result == 0 || result == 3)) { MarksMoved(b[@"path"], b[@"text"]); [self filesChanged]; }
        reply(@(result), nil);
        return;
    }
    NSString *what = b[@"do"];
    NSDictionary *file = b[@"file"] == NSNull.null ? nil : b[@"file"];
    if ([what isEqualToString:@"ask"]) { [self ask:b in:m.webView.window reply:reply]; return; }
    if ([what isEqualToString:@"trash"]) { reply([self trash:b[@"path"] ?: @""], nil); return; }
    if ([what isEqualToString:@"claude"]) { reply([self handOver:b], nil); return; }
    if ([what isEqualToString:@"take"]) {
        reply([self takeFilesFrom:[b[@"from"] isEqual:@"drop"] ? [NSPasteboard pasteboardWithName:NSPasteboardNameDrag] : NSPasteboard.generalPasteboard], nil);
        return;
    }
    if ([what isEqualToString:@"start"]) {
        reply(@{ @"home": HomeFolder(), @"root": NotesFolder(), @"scratch": ScratchFile(), @"y": @(m.webView == self.web ? self.lastScroll : 0) }, nil);
        return;
    }
    if ([what isEqualToString:@"groups"]) self.groups = b[@"groups"];
    // The first page sets the place only once it has been scrolled to where it was.
    else if ([what isEqualToString:@"place"]) [self keepPlace:self.place scrolled:[b[@"y"] doubleValue]];
    else if ([what isEqualToString:@"details"]) {
        self.details = b[@"rows"];
        [self tell];
    } else if ([what isEqualToString:@"state"]) {
        self.source = [b[@"source"] boolValue];
        self.pictureChosen = [b[@"picture"] boolValue];
    } else if ([what isEqualToString:@"menu"]) {
        self.pointed = file;
        self.picturePointed = NO;
        [self showMenu];
    } else if ([what isEqualToString:@"pick"]) self.picked = file;
    else if ([what isEqualToString:@"point"]) {
        self.pointed = file;
        self.inTable = [b[@"table"] boolValue];
        self.canStyle = [b[@"style"] boolValue];
        self.picturePointed = [b[@"picture"] boolValue];
    }
    else if ([what isEqualToString:@"opened"]) { Opened(b[@"path"]); [self filesChanged]; }
    // From the scratch window: the main window shows the file.
    else if ([what isEqualToString:@"show"]) {
        [self.web.window makeKeyAndOrderFront:nil];
        [self run:@"md.open(path)" with:b[@"path"] in:self.web];
    }
    else if ([what isEqualToString:@"look"]) [self look:file[@"path"]];
    else if ([what isEqualToString:@"reveal"]) [self reveal:file[@"path"]];
    else if ([what isEqualToString:@"copy"]) CopyText(b[@"text"] ?: @"");
    else if ([what isEqualToString:@"browse"]) [self browse:[NSURL URLWithString:b[@"url"] ?: @""]];
    reply(nil, nil);
}

#pragma mark Commands

- (void)openFile:(id)s { [self run:@"md.open(path)" with:self.path in:self.web]; }

/// Shows a file large, or puts it away again.
- (void)look:(NSString *)path {
    QLPreviewPanel *p = QLPreviewPanel.sharedPreviewPanel;
    if (Testing()) { printf("would look at %s\n", path.lastPathComponent.UTF8String); return; }
    if (p.visible) { [p orderOut:nil]; return; }
    if (![NSFileManager.defaultManager fileExistsAtPath:path ?: @""]) { NSBeep(); return; }
    self.looked = path;
    [self.front.window makeFirstResponder:self.front];
    [p makeKeyAndOrderFront:nil];
    [p reloadData];
}
- (void)quickLook:(id)s { [self look:self.path]; }

- (void)reveal:(NSString *)path {
    if (Testing()) printf("would show %s in Finder\n", path.lastPathComponent.UTF8String);
    else if ([NSFileManager.defaultManager fileExistsAtPath:path ?: @""]) [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[ [NSURL fileURLWithPath:path] ]];
    else NSBeep();
}
- (void)showInFinder:(id)s { [self reveal:self.path]; }
- (void)copyPath:(id)s { CopyText(self.path); }

/// The file under the pointer, or else the text in the window in front.
- (void)copyFile:(id)s {
    if (self.pointed) [self run:@"md.copyFile(path)" with:self.path in:self.web];
    else [self run:@"md.copyFile()" with:@""];
}
- (void)copyFormatted:(id)s { [self run:@"md.copyFormatted()" with:@""]; }

- (void)addFormat:(NSArray *)i to:(NSMenu *)menu {
    NSMenuItem *item = [menu addItemWithTitle:i[0] action:@selector(format:) keyEquivalent:i[2]];
    item.keyEquivalentModifierMask = NSEventModifierFlagCommand | [i[3] unsignedIntegerValue];
    item.representedObject = i[1];
    item.target = self;
}

- (void)format:(NSMenuItem *)s { [self run:@"md.format(path)" with:s.representedObject]; }

- (void)addTableCommands:(NSMenu *)menu {
    for (NSArray *i in @[ @[ @"Add Row Above", @"rowAbove" ], @[ @"Add Row Below", @"rowBelow" ], @[ @"Add Column Before", @"columnBefore" ], @[ @"Add Column After", @"columnAfter" ], @[], @[ @"Delete Row", @"deleteRow" ], @[ @"Delete Column", @"deleteColumn" ], @[ @"Delete Table", @"deleteTable" ] ]) {
        if (!i.count) { [menu addItem:NSMenuItem.separatorItem]; continue; }
        NSMenuItem *item = [menu addItemWithTitle:i[0] action:@selector(format:) keyEquivalent:@""];
        item.representedObject = i[1];
        item.target = self;
    }
}

- (void)resizeText:(NSMenuItem *)s { web_resize((int32_t)s.tag); }
- (void)switchTheme:(id)s { web_switch_theme(); }
- (void)toggleSidebar:(id)s { self.sidebarPressed = YES; [self tell]; }
- (void)showSource:(id)s { [self run:@"md.source()" with:@""]; }
- (void)goBeside:(NSMenuItem *)s { self.beside = (int)s.tag; [self tell]; }
/// The picture under the pointer, or else the selected one.
- (void)editCaption:(id)s { [self run:@"md.caption(path)" with:self.pointed ? @"pointed" : @"selected"]; }
- (void)goTo:(NSMenuItem *)s { [self run:@"md.go(path)" with:s.representedObject in:self.web]; }

/// Commands that begin with typing: search, Open by Name and Find.
- (void)find:(NSMenuItem *)s {
    PageView *web = [@[ @"all", @"open" ] containsObject:s.representedObject] ? self.web : self.front;
    [web.window makeKeyAndOrderFront:nil];
    [web.window makeFirstResponder:web];
    [self run:@"md.find(path)" with:s.representedObject in:web];
}

- (BOOL)validateMenuItem:(NSMenuItem *)i {
    SEL a = i.action;
    BOOL scratch = self.front == self.scratch && self.scratch, file = IsMarkdown(self.place), text = scratch || file;
    // The scratch text isn't one of the files, and the open file behind it must not be changed by mistake.
    if (scratch && !self.pointed)
        for (NSString *name in @[ @"markFile:", @"renameFile:", @"moveFile:", @"trashFile:", @"quickLook:", @"showInFinder:" ]) if (a == NSSelectorFromString(name)) return NO;
    if (a == @selector(toggleSidebar:)) i.title = self.sidebar ? @"Hide Sidebar" : @"Show Sidebar";
    if (a == @selector(switchTheme:)) i.title = web_opposite() ? @"Use System Appearance" : web_is_dark() ? @"Use Light Appearance" : @"Use Dark Appearance";
    if (a == @selector(resizeText:)) return web_can_resize((int32_t)i.tag);
    if (a == @selector(toggleInspector:)) i.title = web_inspector() ? @"Hide Inspector" : @"Show Inspector";
    if (a == @selector(showSource:)) {
        i.title = self.source && !scratch ? @"Hide Markdown Source" : @"Show Markdown Source";
        return text;
    }
    if (a == @selector(editCaption:)) return self.pointed ? self.picturePointed : self.pictureChosen && !scratch;
    if (a == @selector(chooseLanguage:)) {
        i.state = [i.representedObject isEqual:self.language];
        return YES;
    }
    if (a == @selector(format:)) return text && (scratch || !self.source);
    if (a == @selector(doInClaude:) || a == @selector(askInChat:) || a == @selector(copyFormatted:)) return text;
    if (a == @selector(copyFile:)) return self.pointed ? IsMarkdown(self.path) : text;
    if (a == @selector(markFile:)) {
        BOOL on = HasMark(self.path, i.representedObject);
        i.title = [i.representedObject isEqual:@"F"] ? (on ? @"Remove from Favourites" : @"Add to Favourites") : on ? @"Unarchive" : @"Archive";
    }
    if (a == @selector(markFile:) || a == @selector(renameFile:) || a == @selector(moveFile:) || a == @selector(trashFile:) || a == @selector(openFile:)) return IsMarkdown(self.path) && !self.web.window.attachedSheet;
    if (a == @selector(quickLook:) || a == @selector(showInFinder:) || a == @selector(copyPath:)) return self.path != nil;
    return !self.web.window.attachedSheet;
}

- (void)addMenus {
    NSMenu *bar = NSApp.mainMenu;
    NSMenuItem *(^add)(NSMenu *, NSInteger, NSString *, SEL, NSString *, NSEventModifierFlags) = ^(NSMenu *to, NSInteger at, NSString *title, SEL action, NSString *key, NSEventModifierFlags flags) {
        NSMenuItem *i = [to insertItemWithTitle:title action:action keyEquivalent:key atIndex:at];
        i.keyEquivalentModifierMask = NSEventModifierFlagCommand | flags;
        i.target = action == @selector(goBack:) || action == @selector(goForward:) ? self.web : self;
        return i;
    };
    NSEventModifierFlags shift = NSEventModifierFlagShift, option = NSEventModifierFlagOption, control = NSEventModifierFlagControl;
    NSMenu *app = [bar itemAtIndex:0].submenu;
    [app insertItemWithTitle:@"About MD Editor" action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@"" atIndex:0];
    [app insertItem:NSMenuItem.separatorItem atIndex:1];
    NSMenu *file = [[NSMenu alloc] initWithTitle:@"File"];
    for (NSArray *i in @[
        @[ @"New File", @"newFile:", @"n", @0 ], @[ @"Scratch", @"showScratch:", @"n", @(shift) ], @[],
        @[ @"Open…", @"openPanel:", @"o", @0 ], @[ @"Open by Name…", @"find:", @"o", @(shift), @"open" ], @[ @"Choose Notes Folder…", @"chooseNotes:", @"", @0 ], @[],
        @[ @"Do It in Claude Code", @"doInClaude:", @"\r", @(shift) ], @[ @"Ask in a Claude Chat", @"askInChat:", @"\r", @(shift | option) ], @[],
        @[ @"Add to Favourites", @"markFile:", @"d", @0, @"F" ], @[ @"Archive", @"markFile:", @"a", @(control), @"A" ], @[ @"Rename…", @"renameFile:", @"", @0 ], @[ @"Move To" ], @[],
        @[ @"Quick Look", @"quickLook:", @"y", @0 ], @[ @"Show in Finder", @"showInFinder:", @"r", @(shift) ], @[],
        @[ @"Move to Trash", @"trashFile:", @"", @0 ],
    ]) {
        if (!i.count) [file addItem:NSMenuItem.separatorItem];
        else if (i.count == 1) [file addItem:self.moveItem];
        else add(file, file.numberOfItems, i[0], NSSelectorFromString(i[1]), i[2], [i[3] unsignedIntegerValue]).representedObject = i.count > 4 ? i[4] : nil;
    }
    [bar insertItemWithTitle:@"" action:nil keyEquivalent:@"" atIndex:1].submenu = file;

    NSMenu *edit = [bar itemAtIndex:2].submenu, *view = [bar itemAtIndex:3].submenu;
    NSInteger copy = [edit indexOfItemWithTarget:nil andAction:@selector(copy:)];
    add(edit, copy + 1, @"Copy Whole File", @selector(copyFile:), @"c", shift);
    add(edit, copy + 2, @"Copy with Formatting", @selector(copyFormatted:), @"", 0);
    NSMenu *find = [[NSMenu alloc] initWithTitle:@"Find"];
    for (NSArray *i in @[ @[ @"Find…", @"page", @"f", @0 ], @[ @"Find Next", @"next", @"g", @0 ], @[ @"Find Previous", @"previous", @"g", @(NSEventModifierFlagShift) ], @[ @"Search All Files…", @"all", @"f", @(NSEventModifierFlagShift) ] ])
        add(find, find.numberOfItems, i[0], @selector(find:), i[2], [i[3] unsignedIntegerValue]).representedObject = i[1];
    [edit addItem:NSMenuItem.separatorItem];
    [edit addItemWithTitle:@"Find" action:nil keyEquivalent:@""].submenu = find;
    [self addSpellingMenusTo:edit];
    add(view, 0, @"Hide Sidebar", @selector(toggleSidebar:), @"s", NSEventModifierFlagControl);
    add(view, 1, @"Show Inspector", @selector(toggleInspector:), @"i", NSEventModifierFlagOption);
    [view insertItem:NSMenuItem.separatorItem atIndex:2];
    add(view, 3, @"Show Markdown Source", @selector(showSource:), @"u", NSEventModifierFlagOption);
    [view insertItem:NSMenuItem.separatorItem atIndex:4];
    add(view, 5, @"Make Text Bigger", @selector(resizeText:), @"+", 0).tag = 1;
    // Command-Plus also works without the Shift key.
    NSMenuItem *plus = add(view, 6, @"Make Text Bigger", @selector(resizeText:), @"=", 0);
    plus.tag = 1;
    plus.hidden = YES;
    plus.allowsKeyEquivalentWhenHidden = YES;
    add(view, 7, @"Make Text Smaller", @selector(resizeText:), @"-", 0).tag = -1;
    add(view, 8, @"Make Text Normal Size", @selector(resizeText:), @"0", 0).tag = 0;
    [view insertItem:NSMenuItem.separatorItem atIndex:9];
    add(view, 10, @"Use Dark Appearance", @selector(switchTheme:), @"", 0);
    [view insertItem:NSMenuItem.separatorItem atIndex:11];

    NSMenu *go = [[NSMenu alloc] initWithTitle:@"Go"];
    add(go, 0, @"Back", @selector(goBack:), @"[", 0);
    add(go, 1, @"Forward", @selector(goForward:), @"]", 0);
    [go addItem:NSMenuItem.separatorItem];
    for (NSArray *place in @[ @[ @"All Files", @"files:", @"l" ], @[ @"Favourites", @"files:favourites", @"" ], @[ @"Archived", @"files:archived", @"" ] ])
        add(go, go.numberOfItems, place[0], @selector(goTo:), place[2], option).representedObject = place[1];
    [go addItem:NSMenuItem.separatorItem];
    // Through the sidebar, from top to bottom.
    add(go, go.numberOfItems, @"Next in Sidebar", @selector(goBeside:), @"\uF701", NSEventModifierFlagOption).tag = 1;
    add(go, go.numberOfItems, @"Previous in Sidebar", @selector(goBeside:), @"\uF700", NSEventModifierFlagOption).tag = -1;
    [bar insertItemWithTitle:@"" action:nil keyEquivalent:@"" atIndex:4].submenu = go;

    NSMenu *format = [[NSMenu alloc] initWithTitle:@"Format"];
    for (NSArray *i in [ParagraphStyles() arrayByAddingObjectsFromArray:@[ @[],
        @[ @"Bold", @"bold", @"b", @0 ], @[ @"Italic", @"italic", @"i", @0 ], @[ @"Strikethrough", @"strikethrough", @"x", @(shift) ], @[ @"Code", @"code", @"e", @0 ], @[ @"Code Block", @"codeblock", @"c", @(option) ], @[ @"Add Link…", @"link", @"k", @0 ], @[],
        @[ @"Bulleted List", @"bullets", @"8", @(shift) ], @[ @"Numbered List", @"numbers", @"7", @(shift) ], @[ @"Checklist", @"checklist", @"l", @(shift) ], @[ @"Quote…", @"quote", @"", @0 ], @[ @"Divider", @"divider", @"", @0 ], @[],
    ]]) {
        if (i.count) [self addFormat:i to:format];
        else [format addItem:NSMenuItem.separatorItem];
    }
    add(format, format.numberOfItems, @"Edit Caption…", @selector(editCaption:), @"", 0);
    NSMenu *table = [[NSMenu alloc] initWithTitle:@"Table"];
    add(table, 0, @"Insert Table", @selector(format:), @"", 0).representedObject = @"table";
    [table addItem:NSMenuItem.separatorItem];
    [self addTableCommands:table];
    [format addItemWithTitle:@"Table" action:nil keyEquivalent:@""].submenu = table;
    [bar insertItemWithTitle:@"" action:nil keyEquivalent:@"" atIndex:3].submenu = format;
}

#pragma mark Quick Look

- (NSInteger)numberOfPreviewItemsInPreviewPanel:(QLPreviewPanel *)p { return self.looked ? 1 : 0; }
- (id<QLPreviewItem>)previewPanel:(QLPreviewPanel *)p previewItemAtIndex:(NSInteger)i { return [NSURL fileURLWithPath:self.looked]; }

#pragma mark Navigation

// Web links open in the browser. The web view itself never leaves the app.
- (void)webView:(WKWebView *)w decidePolicyForNavigationAction:(WKNavigationAction *)a decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    NSURL *url = a.request.URL;
    if (a.targetFrame.isMainFrame && [url.scheme isEqualToString:@"mdeditor"] && [url.path hasPrefix:@"/editor/"]) { decide(WKNavigationActionPolicyAllow); return; }
    decide(WKNavigationActionPolicyCancel);
    if (a.navigationType == WKNavigationTypeLinkActivated) [self browse:url];
}

- (void)browse:(NSURL *)url {
    if (![@[ @"http", @"https", @"mailto" ] containsObject:url.scheme.lowercaseString ?: @""]) return;
    if (Testing()) printf("would open %s in the browser\n", url.absoluteString.UTF8String);
    else [NSWorkspace.sharedWorkspace openURL:url];
}

- (void)webView:(WKWebView *)w didFinishNavigation:(WKNavigation *)n {
    if (w != self.web) return;
    self.ready = YES;
    NSArray *paths = self.waiting;
    self.waiting = [NSMutableArray array];
    [self openPaths:paths];
    if (Testing()) RunSteps(w);
}

// macOS can end the page's process when memory runs out. Everything typed is on disk by then, up to the last second.
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)w { [w reload]; }

- (WKWebViewConfiguration *)configuration {
    WKWebViewConfiguration *cfg = [WKWebViewConfiguration new];
    cfg.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];
    [cfg setURLSchemeHandler:self forURLScheme:@"mdeditor"];
    for (NSString *name in @[ @"write", @"act" ]) [cfg.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:name];
    if (@available(macOS 15.0, *)) cfg.writingToolsBehavior = NSWritingToolsBehaviorComplete;
    return cfg;
}
@end

#pragma mark Called from Blood

int32_t web_open(uint64_t host) {
    NSWindow *window = (__bridge NSWindow *)blood_mac_nswindow(host);
    if (!window) return -1;
    int ends[2];
    if (pipe(ends) != 0) return -1;
    for (int i = 0; i < 2; i++) {
        fcntl(ends[i], F_SETFL, O_NONBLOCK);
        fcntl(ends[i], F_SETFD, FD_CLOEXEC);
    }
    // Curly quotes and long dashes would spoil commands such as "npm run build --watch". They can be
    // turned on in the Edit menu.
    [NSUserDefaults.standardUserDefaults registerDefaults:@{ @"WebContinuousSpellCheckingEnabled": @YES, @"WebGrammarCheckingEnabled": @YES, @"WebAutomaticQuoteSubstitutionEnabled": @NO, @"WebAutomaticDashSubstitutionEnabled": @NO }];

    g_page.tasks = [NSMutableDictionary dictionary];
    g_page.nextTask = 1;
    g_page.wake = ends[1];
    g_page.wakeRead = ends[0];
    PageView *web = [[PageView alloc] initWithFrame:NSZeroRect configuration:g_page.configuration];
    web.navigationDelegate = g_page;
    web.hidden = YES;
    web.allowsBackForwardNavigationGestures = YES;
    // Blood's own background shows until the first page is ready.
    [web setValue:@NO forKey:@"drawsBackground"];
    // While a window edge is dragged, AppKit keeps the margins, so the page follows without a frame of delay.
    web.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    [window.contentView addSubview:web];
    g_page.web = web;
    [g_page addMenus];
    [g_page restore];
    for (NSString *key in @[ @"URL", @"canGoBack", @"canGoForward" ]) [web addObserver:g_page forKeyPath:key options:0 context:NULL];
    [NSApp addObserver:g_page forKeyPath:@"effectiveAppearance" options:0 context:NULL];
    // Blood's sidebar and inspector only know clicks. A right click becomes a click that asks for the menu.
    [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskRightMouseDown | NSEventMaskLeftMouseDown handler:^NSEvent *(NSEvent *e) {
        BOOL asks = e.type == NSEventTypeRightMouseDown || e.modifierFlags & NSEventModifierFlagControl;
        if (e.window != window || window.attachedSheet || NSPointInRect(e.locationInWindow, web.frame)) return e;
        // The keys always belong to the page. Blood's view would take them and do nothing with them.
        dispatch_async(dispatch_get_main_queue(), ^{ if (window.keyWindow && window.firstResponder != web) [window makeFirstResponder:web]; });
        if (!asks || NSPointInRect(e.locationInWindow, NSMakeRect(NSMinX(web.frame), 0, web.frame.size.width, window.frame.size.height)) || e.locationInWindow.y >= NSMaxY(web.frame)) return e;
        g_page.menuWanted = YES;
        for (NSNumber *type in @[ @(NSEventTypeLeftMouseDown), @(NSEventTypeLeftMouseUp) ])
            [NSApp postEvent:[NSEvent mouseEventWithType:type.unsignedIntegerValue location:e.locationInWindow modifierFlags:0 timestamp:e.timestamp windowNumber:e.windowNumber context:nil eventNumber:0 clickCount:1 pressure:1] atStart:NO];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC / 2), dispatch_get_main_queue(), ^{ g_page.menuWanted = NO; });
        return nil;
    }];
    // After a jump to another size, such as when macOS tiles the window, Blood has to look twice before
    // it knows where the page goes.
    for (NSString *name in @[ NSWindowDidResizeNotification, NSWindowDidEndLiveResizeNotification ])
        [NSNotificationCenter.defaultCenter addObserverForName:name object:window queue:nil usingBlock:^(NSNotification *n) { if (!window.inLiveResize) [g_page tell]; }];
    [NSNotificationCenter.defaultCenter addObserverForName:NSSystemColorsDidChangeNotification object:nil queue:nil usingBlock:^(NSNotification *n) { [g_page tell]; }];
    return ends[0];
}

// Blood measures from the top left, AppKit from the bottom left.
void web_place(float x, float y, float w, float h, uint32_t visible) {
    if (!g_page) return;
    NSRect r = NSMakeRect(x, g_page.web.superview.bounds.size.height - y - h, w, h);
    if (!NSEqualRects(g_page.web.frame, r)) g_page.web.frame = r;
    if (g_page.web.hidden == (visible != 0)) g_page.web.hidden = visible == 0;
}

void web_show(const uint8_t *path, size_t path_len) {
    if (!g_page) return;
    // The arrow keys go to the page, also after a click in the sidebar.
    [g_page.web.window makeFirstResponder:g_page.web];
    if (g_page.web.URL) { [g_page run:@"md.go(path)" with:Str(path, path_len) in:g_page.web]; return; }
    NSURLComponents *c = [NSURLComponents new];
    c.scheme = @"mdeditor";
    c.host = @"app";
    c.path = NSProcessInfo.processInfo.environment[@"MD_SELFTEST"] ? @"/editor/selftest.html" : @"/editor/index.html";
    c.fragment = Str(path, path_len);
    [g_page.web loadRequest:[NSURLRequest requestWithURL:c.URL]];
}

enum { kFavourite = 1, kCopy = 2, kClaude = 3, kScratch = 4, kNew = 5, kChooseClaude = 6 };
/// A button in the toolbar or the sidebar.
void web_command(uint32_t what) {
    NSString *path = g_page.place;
    if (what == kFavourite && IsMarkdown(path)) { SetMark(path, @"F", !HasMark(path, @"F")); [g_page filesChanged]; }
    else if (what == kCopy) [g_page run:@"md.copyFile()" with:@"" in:g_page.web];
    else if (what == kClaude) [g_page run:@"md.claude(path)" with:ClaudeChoice() in:g_page.web];
    else if (what == kScratch) [g_page showScratch:nil];
    else if (what == kNew) [g_page newFile:nil];
    else if (what == kChooseClaude) [g_page showClaudeMenu];
}

/// True once after a right click in the sidebar or the inspector.
uint32_t web_wants_menu(void) {
    BOOL wanted = g_page.menuWanted;
    g_page.menuWanted = NO;
    return wanted;
}

void web_menu(const uint8_t *path, size_t path_len) { [g_page run:@"md.menu(path)" with:Str(path, path_len) in:g_page.web]; }

void web_step(int32_t by) {
    if (by < 0) [g_page.web goBack]; else [g_page.web goForward];
}

uint32_t web_can_step(int32_t by) { return by < 0 ? g_page.web.canGoBack : g_page.web.canGoForward; }

void web_reply(uint64_t task, const uint8_t *mime, size_t mime_len, const uint8_t *data, size_t data_len, int32_t status) {
    [g_page answer:task type:Str(mime, mime_len) data:[NSData dataWithBytes:data length:data_len] status:status];
}

static void FolderChanged(ConstFSEventStreamRef s, void *x, size_t n, void *paths, const FSEventStreamEventFlags *flags, const FSEventStreamEventId *ids) {
    // Projects are full of other files that change all the time.
    BOOL ours = NO;
    for (size_t i = 0; i < n && !ours; i++) ours = IsMarkdown(((__bridge NSArray *)paths)[i]) || flags[i] & (kFSEventStreamEventFlagItemIsDir | kFSEventStreamEventFlagMustScanSubDirs);
    if (!ours) return;
    g_page.folderChanged = YES;
    [g_page tell];
    [g_page run:@"md.changed()" with:@"" in:g_page.web];
}

/// Watches the notes folder and the folders of all other known files, also for changes by other apps.
void web_watch(void) {
    static FSEventStreamRef stream;
    static NSArray *watched;
    NSMutableOrderedSet *folders = [NSMutableOrderedSet orderedSetWithObject:NotesFolder()];
    [folders addObjectsFromArray:[OutsideFolders().allObjects sortedArrayUsingSelector:@selector(compare:)]];
    if ([folders.array isEqual:watched]) return;
    watched = folders.array;
    // The folder has to exist to be watched, and it is where the first file goes.
    [NSFileManager.defaultManager createDirectoryAtPath:NotesFolder() withIntermediateDirectories:YES attributes:nil error:nil];
    if (stream) { FSEventStreamStop(stream); FSEventStreamInvalidate(stream); FSEventStreamRelease(stream); }
    stream = FSEventStreamCreate(NULL, FolderChanged, NULL, (__bridge CFArrayRef)watched, kFSEventStreamEventIdSinceNow, 0.2, kFSEventStreamCreateFlagNoDefer | kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagUseCFTypes);
    if (!stream) return;
    FSEventStreamSetDispatchQueue(stream, dispatch_get_main_queue());
    FSEventStreamStart(stream);
}

/// Runs JavaScript and waits for the answer, for at most five seconds.
static id Ask(WKWebView *web, NSString *js, NSDictionary *arguments) {
    __block id answer = nil;
    __block BOOL done = NO;
    [web callAsyncJavaScript:js arguments:arguments inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:^(id r, NSError *e) {
        answer = r;
        done = YES;
    }];
    NSDate *limit = [NSDate dateWithTimeIntervalSinceNow:5];
    while (!done && limit.timeIntervalSinceNow > 0) [NSRunLoop.mainRunLoop runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
    return answer;
}

/// Saves everything in one window, and asks about texts that can't be saved as they are.
static void Finish(PageView *web) {
    for (NSDictionary *page in Ask(web, @"return await md.finish()", nil)) {
        BOOL failed = [page[@"trouble"] isEqual:@"failed"];
        NSAlert *alert = [NSAlert new];
        alert.messageText = [NSString stringWithFormat:failed ? @"“%@” couldn’t be saved" : [page[@"trouble"] isEqual:@"deleted"] ? @"“%@” was deleted by another app" : @"“%@” was changed by another app", [[page[@"path"] lastPathComponent] stringByDeletingPathExtension]];
        alert.informativeText = failed ? @"Your last changes are not on disk." : @"The version you don’t choose is kept in the backups.";
        [alert addButtonWithTitle:failed ? @"Try Again" : @"Keep Mine"];
        [alert addButtonWithTitle:failed ? @"Quit Anyway" : @"Use Theirs"];
        BOOL first;
        do {
            if (Testing()) printf("question: %s\n", alert.messageText.UTF8String);
            first = Testing() ? !failed : [alert runModal] == NSAlertFirstButtonReturn;
        } while (![Ask(web, @"return await md.resolve(path, how)", @{ @"path": page[@"path"], @"how": failed ? @"save" : first ? @"keepMine" : @"useTheirs" }) boolValue] && first && !Testing());
    }
}

/// The app is about to quit.
void web_finish(void) {
    if (g_page.scratch) Finish(g_page.scratch);
    if (g_page.web) Finish(g_page.web);
}

/// Empties the pipe that woke the window. Returns 1 if the sidebar command was chosen, plus 2 if the
/// folder changed, plus 4 for the next file in the sidebar or 8 for the previous one.
uint32_t web_news(uint32_t sidebar) {
    char c;
    while (g_page && read(g_page.wakeRead, &c, 1) == 1) {}
    BOOL pressed = g_page.sidebarPressed;
    g_page.sidebarPressed = NO;
    g_page.sidebar = pressed ? !sidebar : sidebar;
    BOOL changed = g_page.folderChanged;
    g_page.folderChanged = NO;
    int beside = g_page.beside;
    g_page.beside = 0;
    return (pressed ? 1 : 0) | (changed ? 2 : 0) | (beside > 0 ? 4 : beside < 0 ? 8 : 0);
}

static uint64_t Give(NSString *s, uint8_t *into, size_t cap) {
    NSData *utf8 = [s dataUsingEncoding:NSUTF8StringEncoding];
    if (utf8.length > cap) return 0;
    memcpy(into, utf8.bytes, utf8.length);
    return utf8.length;
}

/// The path that is shown now.
uint64_t web_at(uint8_t *into, size_t cap) { return Give(g_page.place, into, cap); }

/// What to begin with, or 0 for a new file. This is the first call from Blood, before there is a window.
uint64_t web_last_page(uint8_t *into, size_t cap) {
    if (!g_page) {
        g_page = [Page new];
        g_page.waiting = [NSMutableArray array];
        TakeFilesFromFinder();
    }
    return Give(g_page.lastPage ?: @"", into, cap);
}

/// The rows of the inspector, one per line: level, name and path. Level 0 is the name of a group.
uint64_t web_details(uint8_t *into, size_t cap) { return Give(g_page.details ?: @"", into, cap); }
void web_detail(uint32_t row) { [g_page.web callAsyncJavaScript:@"md.detail(row)" arguments:@{ @"row": @(row) } inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil]; }

uint64_t web_root(uint8_t *into, size_t cap) { return Give(NotesFolder(), into, cap); }
uint64_t web_support(uint8_t *into, size_t cap) { return Give(SupportFolder(), into, cap); }
uint64_t web_marks(uint8_t *into, size_t cap) { return Give(AllMarks(), into, cap); }

/// The folder with the page's own files inside the app, or 0 when there is none.
uint64_t web_resources(uint8_t *into, size_t cap) {
    NSString *dir = [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"editor"];
    return [NSFileManager.defaultManager fileExistsAtPath:dir] ? Give(dir, into, cap) : 0;
}

uint32_t web_is_dark(void) {
    NSAppearance *a = NSApplication.sharedApplication.effectiveAppearance;
    return [[a bestMatchFromAppearancesWithNames:@[ NSAppearanceNameAqua, NSAppearanceNameDarkAqua ]] isEqualToString:NSAppearanceNameDarkAqua];
}

uint32_t web_accent(void) {
    __block NSColor *c;
    [NSApplication.sharedApplication.effectiveAppearance performAsCurrentDrawingAppearance:^{
        c = [NSColor.controlAccentColor colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
    }];
    return ((uint32_t)lround(c.redComponent * 255) << 16) | ((uint32_t)lround(c.greenComponent * 255) << 8) | (uint32_t)lround(c.blueComponent * 255);
}
