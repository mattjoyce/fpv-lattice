// Package files writes files whole.
package files

import (
	"errors"
	"os"
	"path/filepath"
)

// The builder and the site can run as different users that share a group.
const mode = 0o640

// Replace puts raw at path in one step, so a crash can't leave half a file.
func Replace(path string, raw []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".new-*")
	if err != nil {
		return err
	}
	_, err = tmp.Write(raw)
	if err = errors.Join(err, tmp.Chmod(mode), tmp.Sync(), tmp.Close()); err == nil {
		err = os.Rename(tmp.Name(), path)
	}
	if err != nil {
		return errors.Join(err, os.Remove(tmp.Name()))
	}
	return nil
}
