package com.example.notes.repository;

import com.example.notes.model.Note;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

/**
 * Persistence layer for Note entities.
 */
public interface NoteRepository extends JpaRepository<Note, Long> {

    List<Note> findAllByOrderByUpdatedAtDescIdDesc();

    List<Note> findByTitleContainingIgnoreCaseOrContentContainingIgnoreCaseOrderByUpdatedAtDescIdDesc(
            String titleQuery, String contentQuery);
}
