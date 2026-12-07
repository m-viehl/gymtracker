package dev.gymtracker;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.SyncFailedException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Plain file operations in a folder picked with the Storage Access Framework (SPEC.md "Storage").
 * Deliberately dumb: safe writes, fallbacks and backups are done in TypeScript (src/store.ts). The JS side is src/folder.ts.
 * Paths are relative to the picked folder and at most one directory deep ("sessions/2026-11.json").
 */
@CapacitorPlugin(name = "SafFolder")
public class SafFolderPlugin extends Plugin {
    private static final String PREFS = "safFolder";
    private static final String KEY_URI = "uri";
    private static final int RW = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;

    private ContentResolver resolver() {
        return getContext().getContentResolver();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Activity.MODE_PRIVATE);
    }

    /** "Documents/GymTracker" for a tree on the primary storage. */
    private static String displayName(Uri tree) {
        String id = DocumentsContract.getTreeDocumentId(tree);
        int colon = id.indexOf(':');
        String path = colon >= 0 ? id.substring(colon + 1) : id;
        return path.isEmpty() ? id : path;
    }

    private static JSObject folderResult(Uri tree) {
        JSObject r = new JSObject();
        r.put("uri", tree.toString());
        r.put("name", displayName(tree));
        return r;
    }

    // --- Picking the folder ---

    @PluginMethod
    public void pick(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(RW | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            call.resolve(new JSObject());
            return;
        }
        Uri tree = data.getData();
        try {
            resolver().takePersistableUriPermission(tree, RW);
        } catch (SecurityException e) {
            call.reject("Couldn't get permanent access to this folder: " + e.getMessage());
            return;
        }
        call.resolve(folderResult(tree));
    }

    @PluginMethod
    public void current(PluginCall call) {
        String saved = prefs().getString(KEY_URI, null);
        if (saved != null) {
            for (UriPermission p : resolver().getPersistedUriPermissions()) {
                if (p.getUri().toString().equals(saved) && p.isReadPermission() && p.isWritePermission()) {
                    call.resolve(folderResult(Uri.parse(saved)));
                    return;
                }
            }
        }
        call.resolve(new JSObject()); // none, or the permission was revoked: the app asks for a folder again
    }

    @PluginMethod
    public void setCurrent(PluginCall call) {
        String uri = call.getString("uri");
        String old = prefs().getString(KEY_URI, null);
        prefs().edit().putString(KEY_URI, uri).apply();
        if (old != null && !old.equals(uri)) {
            try {
                resolver().releasePersistableUriPermission(Uri.parse(old), RW);
            } catch (SecurityException ignored) {
                // already gone
            }
        }
        call.resolve();
    }

    // --- Documents ---

    private static final class Doc {
        final String id;
        final String mime;
        final int flags;

        Doc(String id, String mime, int flags) {
            this.id = id;
            this.mime = mime;
            this.flags = flags;
        }

        boolean isDir() {
            return Document.MIME_TYPE_DIR.equals(mime);
        }
    }

    private Uri docUri(Uri tree, String id) {
        return DocumentsContract.buildDocumentUriUsingTree(tree, id);
    }

    private Map<String, Doc> children(Uri tree, String parentId) throws IOException {
        String[] cols = {Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_FLAGS};
        Map<String, Doc> out = new HashMap<>();
        try (Cursor c = resolver().query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId), cols, null, null, null)) {
            if (c == null) throw new IOException("Can't list the folder (was it deleted or the permission revoked?)");
            while (c.moveToNext()) out.put(c.getString(1), new Doc(c.getString(0), c.getString(2), c.getInt(3)));
        } catch (SecurityException e) {
            throw new IOException("No access to the folder (was the permission revoked?)");
        }
        return out;
    }

    /** The document id of [dir] ("" = the folder itself), or null if it doesn't exist and [create] is false. */
    private String dirId(Uri tree, String dir, boolean create) throws IOException {
        String root = DocumentsContract.getTreeDocumentId(tree);
        if (dir.isEmpty()) return root;
        Doc d = children(tree, root).get(dir);
        if (d != null && d.isDir()) return d.id;
        if (!create) return null;
        return create(tree, root, Document.MIME_TYPE_DIR, dir);
    }

    /** Creates a document and checks the provider didn't pick a different name (e.g. "x (1).json"). */
    private String create(Uri tree, String parentId, String mime, String name) throws IOException {
        Uri u = DocumentsContract.createDocument(resolver(), docUri(tree, parentId), mime, name);
        if (u == null) throw new IOException("Couldn't create " + name);
        String id = DocumentsContract.getDocumentId(u);
        String actual = null;
        for (Map.Entry<String, Doc> e : children(tree, parentId).entrySet()) if (e.getValue().id.equals(id)) actual = e.getKey();
        if (!name.equals(actual)) {
            try {
                DocumentsContract.deleteDocument(resolver(), u);
            } catch (Exception ignored) {
                // best effort
            }
            throw new IOException("Couldn't create " + name + " (the folder named it \"" + actual + "\")");
        }
        return id;
    }

    private static String[] split(String path) {
        int i = path.lastIndexOf('/');
        return i < 0 ? new String[]{"", path} : new String[]{path.substring(0, i), path.substring(i + 1)};
    }

    private Doc find(Uri tree, String path) throws IOException {
        String[] p = split(path);
        String dir = dirId(tree, p[0], false);
        if (dir == null) return null;
        Doc d = children(tree, dir).get(p[1]);
        return d == null || d.isDir() ? null : d;
    }

    private String readText(Uri uri) throws IOException {
        try (InputStream in = resolver().openInputStream(uri)) {
            if (in == null) throw new FileNotFoundException(uri.toString());
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    private void writeText(Uri uri, String text) throws IOException {
        try (ParcelFileDescriptor pfd = resolver().openFileDescriptor(uri, "wt")) {
            if (pfd == null) throw new FileNotFoundException(uri.toString());
            try (FileOutputStream out = new FileOutputStream(pfd.getFileDescriptor())) {
                out.write(text.getBytes(StandardCharsets.UTF_8));
                out.flush();
                try {
                    out.getFD().sync();
                } catch (SyncFailedException ignored) {
                    // not every provider supports it
                }
            }
        }
    }

    private interface Op {
        void run(PluginCall call, Uri tree) throws Exception;
    }

    /** Runs a file operation, turning exceptions into a rejected call with a readable message. */
    private void op(PluginCall call, Op op) {
        String uri = call.getString("uri");
        if (uri == null) {
            call.reject("No folder");
            return;
        }
        try {
            op.run(call, Uri.parse(uri));
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : e.toString());
        }
    }

    @PluginMethod
    public void list(PluginCall call) {
        op(call, (c, tree) -> {
            JSArray names = new JSArray();
            String dir = dirId(tree, c.getString("dir", ""), false);
            if (dir != null) for (Map.Entry<String, Doc> e : children(tree, dir).entrySet()) if (!e.getValue().isDir()) names.put(e.getKey());
            JSObject r = new JSObject();
            r.put("names", names);
            c.resolve(r);
        });
    }

    @PluginMethod
    public void read(PluginCall call) {
        op(call, (c, tree) -> {
            Doc d = find(tree, c.getString("path"));
            JSObject r = new JSObject();
            if (d != null) r.put("text", readText(docUri(tree, d.id)));
            c.resolve(r);
        });
    }

    @PluginMethod
    public void write(PluginCall call) {
        op(call, (c, tree) -> {
            String path = c.getString("path");
            String text = c.getString("text", "");
            Doc d = find(tree, path);
            String id;
            if (d != null) id = d.id;
            else {
                String[] p = split(path);
                // octet-stream for non-.json names so the provider doesn't append ".json" to "x.json.new"
                id = create(tree, dirId(tree, p[0], true), p[1].endsWith(".json") ? "application/json" : "application/octet-stream", p[1]);
            }
            writeText(docUri(tree, id), text);
            c.resolve();
        });
    }

    @PluginMethod
    public void rename(PluginCall call) {
        op(call, (c, tree) -> {
            String path = c.getString("path");
            String newName = c.getString("newName");
            Doc d = find(tree, path);
            if (d == null) throw new FileNotFoundException(path);
            JSObject r = new JSObject();
            if ((d.flags & Document.FLAG_SUPPORTS_RENAME) == 0) {
                r.put("ok", false);
                c.resolve(r);
                return;
            }
            try {
                Uri renamed = DocumentsContract.renameDocument(resolver(), docUri(tree, d.id), newName);
                if (renamed == null) throw new IOException("Couldn't rename " + path);
            } catch (UnsupportedOperationException e) {
                r.put("ok", false);
                c.resolve(r);
                return;
            }
            String dir = split(path)[0];
            if (find(tree, dir.isEmpty() ? newName : dir + "/" + newName) == null) throw new IOException("Renaming " + path + " to " + newName + " failed");
            r.put("ok", true);
            c.resolve(r);
        });
    }

    @PluginMethod
    public void delete(PluginCall call) {
        op(call, (c, tree) -> {
            Doc d = find(tree, c.getString("path"));
            if (d != null && !DocumentsContract.deleteDocument(resolver(), docUri(tree, d.id))) throw new IOException("Couldn't delete " + c.getString("path"));
            c.resolve();
        });
    }

    // --- Export / import ---

    @PluginMethod
    public void saveFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, call.getString("name", "gymtracker.json"));
        startActivityForResult(call, intent, "saveTo");
    }

    @ActivityCallback
    private void saveTo(PluginCall call, ActivityResult result) {
        JSObject r = new JSObject();
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            r.put("saved", false);
            call.resolve(r);
            return;
        }
        try (OutputStream out = resolver().openOutputStream(data.getData(), "wt")) {
            if (out == null) throw new IOException("Couldn't open the file");
            out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            r.put("saved", true);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Couldn't save the file: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*"); // .json files often have no proper MIME type
        startActivityForResult(call, intent, "opened");
    }

    @ActivityCallback
    private void opened(PluginCall call, ActivityResult result) {
        JSObject r = new JSObject();
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            call.resolve(r);
            return;
        }
        try {
            r.put("text", readText(data.getData()));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Couldn't read the file: " + e.getMessage());
        }
    }
}
