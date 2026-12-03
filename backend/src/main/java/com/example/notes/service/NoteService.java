package com.example.notes.service;

import com.example.notes.model.Note;
import com.example.notes.repository.NoteRepository;
import java.time.Instant;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Business logic for creating, searching, updating, and removing notes.
 */
@Service
public class NoteService {

    private static final int MAX_TITLE_LENGTH = 150;

    private final NoteRepository repository;

    public NoteService(NoteRepository repository) {
        this.repository = repository;
    }

    @Transactional(readOnly = true)
    public List<Note> listNotes(String searchTerm) {
        if (searchTerm == null || searchTerm.isBlank()) {
            return repository.findAllByOrderByUpdatedAtDescIdDesc();
        }
        String trimmed = searchTerm.trim();
        return repository.findByTitleContainingIgnoreCaseOrContentContainingIgnoreCaseOrderByUpdatedAtDescIdDesc(
                trimmed, trimmed);
    }

    @Transactional(readOnly = true)
    public Note fetchById(Long id) {
        if (id == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Note id must not be null");
        }
        return repository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(
                        HttpStatus.NOT_FOUND, "Note not found with id: " + id));
    }

    @Transactional
    public Note createNote(String title, String content) {
        Note entity = new Note();
        entity.setTitle(normalizeTitle(title));
        entity.setContent(normalizeContent(content));
        return repository.save(entity);
    }

    @Transactional
    public Note updateNote(Long id, String title, String content) {
        Note existing = fetchById(id);
        // Validate both fields before modifying the entity, so a validation failure
        // leaves the persisted note unchanged.
        String normalizedTitle = normalizeTitle(title);
        String normalizedContent = normalizeContent(content);
        existing.setTitle(normalizedTitle);
        existing.setContent(normalizedContent);
        Instant now = Instant.now();
        if (existing.getUpdatedAt() != null && !now.isAfter(existing.getUpdatedAt())) {
            now = existing.getUpdatedAt().plusMillis(1);
        }
        existing.setUpdatedAt(now);
        return repository.save(existing);
    }

    @Transactional
    public void removeNote(Long id) {
        Note existing = fetchById(id);
        repository.delete(existing);
    }

    private String normalizeTitle(String title) {
        if (title == null || title.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Title is required");
        }
        String trimmed = title.trim();
        if (trimmed.length() > MAX_TITLE_LENGTH) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Title must be at most " + MAX_TITLE_LENGTH + " characters");
        }
        return trimmed;
    }

    private String normalizeContent(String content) {
        if (content == null || content.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Content is required");
        }
        return content.trim();
    }
}
