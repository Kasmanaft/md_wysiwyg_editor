#import <Cocoa/Cocoa.h>
#import <Quartz/Quartz.h>
#import <WebKit/WebKit.h>

typedef void (^Reply)(id, NSString *);

@interface PageView : WKWebView
@end

@interface Page : NSObject <WKURLSchemeHandler, WKScriptMessageHandlerWithReply, WKNavigationDelegate, NSMenuItemValidation, QLPreviewPanelDataSource, QLPreviewPanelDelegate>
/// The page in Blood's window, and the one in the scratch window once that was opened.
@property (strong) PageView *web, *scratch;
@property (strong) NSPanel *panel;
@property (strong) NSMutableDictionary<NSNumber *, id<WKURLSchemeTask>> *tasks;
/// What the menus act on: the open or selected file, and the file under the pointer while a context
/// menu is open. "path" is its full path.
@property (copy) NSDictionary<NSString *, NSString *> *picked, *pointed;
/// What Quick Look shows.
@property (copy) NSString *looked;
/// The folders inside the notes folder.
@property (copy) NSArray<NSString *> *groups;
/// Files from Finder that came before the page was ready.
@property (strong) NSMutableArray<NSString *> *waiting;
@property uint64_t nextTask;
@property int wake, wakeRead;
@property BOOL sidebar, sidebarPressed, folderChanged, inTable, canStyle, menuWanted, source, pictureChosen, picturePointed, ready;
/// 1 for the next file in the sidebar, -1 for the previous one, or 0.
@property int beside;
/// The rows of the inspector, as web_details gives them to Blood.
@property (copy) NSString *details;
/// The language for spelling, such as "en_CA".
@property (copy) NSString *language;
- (NSString *)path;
- (NSString *)place;
/// The page in front, which the Format, Find and Copy commands act on.
- (PageView *)front;
- (void)run:(NSString *)js with:(NSString *)path;
- (void)run:(NSString *)js with:(NSString *)path in:(PageView *)web;
- (void)tell;
/// Marks or the notes folder changed: the sidebar and the pages read them again.
- (void)filesChanged;
- (WKWebViewConfiguration *)configuration;
- (void)addTableCommands:(NSMenu *)menu;
- (void)addFormat:(NSArray *)i to:(NSMenu *)menu;
@end

/// Files: questions about them, their context menu, and files that come from outside. In files.m.
@interface Page (Files) <NSMenuDelegate>
- (void)ask:(NSDictionary *)question in:(NSWindow *)window reply:(Reply)reply;
- (NSString *)trash:(NSString *)path;
- (NSArray<NSString *> *)takeFilesFrom:(NSPasteboard *)board;
- (void)addFileCommands:(NSMenu *)menu;
- (NSMenuItem *)moveItem;
- (void)showMenu;
- (void)takeKeysBack;
- (void)openPaths:(NSArray<NSString *> *)paths;
- (void)newFile:(id)s;
- (void)openPanel:(id)s;
- (void)renameFile:(id)s;
- (void)trashFile:(id)s;
- (void)markFile:(NSMenuItem *)s;
- (void)chooseNotes:(id)s;
@end
/// Lets Finder open files with the app.
void TakeFilesFromFinder(void);

/// Handing text to Claude. In claude.m.
@interface Page (Claude)
- (NSString *)handOver:(NSDictionary *)message;
- (void)doInClaude:(id)s;
- (void)askInChat:(id)s;
/// The menu of the button in the toolbar.
- (void)showClaudeMenu;
@end
/// What that button does: "code" or "chat".
NSString *ClaudeChoice(void);
/// The address that opens Claude with a prompt that isn't sent yet, or nil if the text is too long for one.
NSURL *ClaudeLink(NSString *kind, NSString *text, NSString *path, BOOL saved);

/// The scratch window. In scratch.m.
@interface Page (Scratch)
- (void)showScratch:(id)s;
@end

/// Everything the app remembers, in settings.m.
@interface Page (Settings)
- (void)restore;
- (void)keepPlace:(NSString *)path scrolled:(double)y;
- (NSString *)lastPage;
- (double)lastScroll;
- (void)toggleInspector:(id)s;
- (void)chooseLanguage:(NSMenuItem *)s;
- (void)addSpellingMenusTo:(NSMenu *)edit;
@end
NSUserDefaults *Settings(void);
/// The home folder ("~" in links), the notes folder, and the folder for the backups, the scratch text and the marks.
NSString *HomeFolder(void);
NSString *NotesFolder(void);
void SetNotesFolder(NSString *folder);
NSString *SupportFolder(void);
NSString *ScratchFile(void);

/// What the app remembers about files: "F" for a favourite, "A" for an archived one. In marks.m.
BOOL HasMark(NSString *path, NSString *mark);
void SetMark(NSString *path, NSString *mark, BOOL on);
/// The file was opened from somewhere else than the sidebar.
void Opened(NSString *path);
void MarksMoved(NSString *from, NSString *to);
void ForgetMarks(NSString *path);
/// One line for each file: path, time of opening and marks, with tabs between them.
NSString *AllMarks(void);
/// The folders of files outside the notes folder.
NSSet<NSString *> *OutsideFolders(void);

// Also called from Blood.
uint32_t web_opposite(void);
uint32_t web_is_dark(void);
void web_switch_theme(void);
uint32_t web_can_resize(int32_t by);
void web_resize(int32_t by);
uint32_t web_inspector(void);
float web_zoom(void);
void web_watch(void);

extern Page *g_page;
/// The clipboard. Tests have their own, so they never replace what someone copied.
void CopyText(NSString *text);
/// Lines at the ends of a menu, and two lines in a row, are removed.
void TidyMenu(NSMenu *menu);
BOOL IsMarkdown(NSString *path);
BOOL IsPicture(NSString *path);

// testing.m
/// True while testing.m drives the app. Nothing outside the app is opened then.
BOOL Testing(void);
/// Performs the steps in MD_STEPS.
void RunSteps(WKWebView *web);
/// The answer that a test prepared for the next question, or nil to really ask.
NSString *PreparedAnswer(NSString *question);
/// A context menu for the next "menu" step. It isn't shown in a test.
void RememberMenu(NSMenu *menu);
